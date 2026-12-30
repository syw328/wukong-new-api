package relay

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	openaichannel "github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	relaytypes "github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type platformChatCall struct {
	path string
	body map[string]any
}

// platformChatServer stands in for the platform's /v1/chat/completions.
func platformChatServer(t *testing.T, contentType, reply string) (*httptest.Server, chan platformChatCall) {
	t.Helper()
	calls := make(chan platformChatCall, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		calls <- platformChatCall{path: r.URL.Path, body: body}
		w.Header().Set("Content-Type", contentType)
		_, _ = w.Write([]byte(reply))
	}))
	t.Cleanup(server.Close)
	return server, calls
}

func platformResponsesContext(stream bool, baseURL string) (*gin.Context, *httptest.ResponseRecorder, *relaycommon.RelayInfo) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	c.Request.Header.Set("Content-Type", "application/json")
	info := &relaycommon.RelayInfo{
		RelayMode:              relayconstant.RelayModeResponses,
		RelayFormat:            relaytypes.RelayFormatOpenAIResponses,
		RequestURLPath:         "/v1/responses",
		OriginModelName:        "gpt-5.6-sol",
		IsStream:               stream,
		RequestConversionChain: []relaytypes.RelayFormat{relaytypes.RelayFormatOpenAIResponses},
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelType:       constant.ChannelTypeOpenAI,
			ChannelBaseUrl:    baseURL,
			ApiKey:            "platform-service-key",
			UpstreamModelName: "gpt-5.6-sol",
		},
	}
	return c, recorder, info
}

func platformResponsesRequest(stream bool) *dto.OpenAIResponsesRequest {
	return &dto.OpenAIResponsesRequest{
		Model:        "gpt-5.6-sol",
		Instructions: json.RawMessage(`"Answer briefly."`),
		Input:        json.RawMessage(`"hi"`),
		Stream:       &stream,
	}
}

func TestPlatformResponsesViaChatSendsChatCompletionsAndAnswersAsResponses(t *testing.T) {
	server, calls := platformChatServer(t, "application/json", `{
		"id":"chatcmpl_1","object":"chat.completion","created":1,"model":"gpt-5.6-sol",
		"choices":[{"index":0,"message":{"role":"assistant","content":"hello there"},"finish_reason":"stop"}],
		"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}
	}`)
	c, recorder, info := platformResponsesContext(false, server.URL)
	adaptor := &openaichannel.Adaptor{}
	adaptor.Init(info)

	usage, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(false))

	require.Nil(t, apiErr)
	call := <-calls
	assert.Equal(t, "/v1/chat/completions", call.path)
	assert.Equal(t, "gpt-5.6-sol", call.body["model"])
	messages, _ := call.body["messages"].([]any)
	require.NotEmpty(t, messages)
	assert.Contains(t, mustJSON(t, messages), "hi")
	assert.Contains(t, mustJSON(t, messages), "Answer briefly.")
	assert.Nil(t, call.body["input"], "the platform receives a chat body, not a Responses body")
	require.NotNil(t, usage)
	assert.Equal(t, 10, usage.TotalTokens)
	var answer map[string]any
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &answer))
	assert.Equal(t, "response", answer["object"])
	assert.Contains(t, recorder.Body.String(), "hello there")
	assert.Equal(t, relayconstant.RelayModeResponses, info.RelayMode, "relay mode is restored for billing and logs")
	assert.Equal(t, "/v1/responses", info.RequestURLPath)
}

// The Responses conversion has no route_id field: a pinned route must still reach the platform, and a key
// that does not allow pinning keeps choosing its own route as before.
func TestPlatformResponsesViaChatKeepsThePinnedRoute(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(t.TempDir()+"/tokens.db"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Token{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB })
	const policy = `{"version":2,"mode":"automatic","default_strategy":"cheapest","allowed_strategies":["cheapest"],"allow_fixed_routes":%t,"model_rules":[]}`
	route := strings.Repeat("a", 24)
	for index, tc := range []struct {
		name, policy string
		want         any
	}{
		{"no policy", "", route},
		{"pinning on", fmt.Sprintf(policy, true), route},
		{"pinning off", fmt.Sprintf(policy, false), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := model.Token{UserId: 7, Key: fmt.Sprintf("pinned-%d", index), RoutingPolicy: tc.policy}
			require.NoError(t, db.Create(&token).Error)
			server, calls := platformChatServer(t, "application/json", `{
				"id":"chatcmpl_1","object":"chat.completion","created":1,"model":"claude-opus-5-6",
				"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],
				"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}
			}`)
			c, _, info := platformResponsesContext(false, server.URL)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"claude-opus-5-6","input":"hi","route_id":"`+route+`"}`))
			info.UserId, info.TokenId = 7, token.Id
			pinned, err := pinnedRouteOf(c, info)
			require.NoError(t, err)
			if tc.want == nil {
				assert.Nil(t, pinned)
			} else {
				assert.Equal(t, mustJSON(t, tc.want), string(pinned))
			}
			if tc.policy != "" {
				return // A key with a policy is only sent through the platform channel, which this fixture is not.
			}
			adaptor := &openaichannel.Adaptor{}
			adaptor.Init(info)
			_, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(false))
			require.Nil(t, apiErr)
			assert.Equal(t, tc.want, (<-calls).body["route_id"])
		})
	}
}

func TestPlatformResponsesViaChatStreamsResponsesEvents(t *testing.T) {
	server, calls := platformChatServer(t, "text/event-stream", strings.Join([]string{
		`data: {"id":"chatcmpl_2","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[{"index":0,"delta":{"role":"assistant","content":"hel"}}]}`,
		`data: {"id":"chatcmpl_2","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}`,
		`data: {"id":"chatcmpl_2","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}`,
		`data: [DONE]`,
		``,
	}, "\n\n"))
	previousTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() { constant.StreamingTimeout = previousTimeout })
	c, recorder, info := platformResponsesContext(true, server.URL)
	adaptor := &openaichannel.Adaptor{}
	adaptor.Init(info)

	usage, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(true))

	require.Nil(t, apiErr)
	call := <-calls
	assert.Equal(t, "/v1/chat/completions", call.path)
	assert.Equal(t, true, call.body["stream"])
	assert.Equal(t, map[string]any{"include_usage": true}, call.body["stream_options"])
	require.NotNil(t, usage)
	assert.Equal(t, 9, usage.TotalTokens)
	body := recorder.Body.String()
	assert.Contains(t, body, "response.output_text.delta")
	assert.Contains(t, body, "response.completed")
}

func TestPlatformResponsesViaChatPassesPlatformErrorsThrough(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusPaymentRequired)
		_, _ = w.Write([]byte(`{"error":{"type":"insufficient_quota","code":"insufficient_quota","message":"算力不足"}}`))
	}))
	defer server.Close()
	c, _, info := platformResponsesContext(false, server.URL)
	adaptor := &openaichannel.Adaptor{}
	adaptor.Init(info)

	usage, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(false))

	assert.Nil(t, usage)
	require.NotNil(t, apiErr)
	assert.Equal(t, http.StatusPaymentRequired, apiErr.StatusCode)
}

func mustJSON(t *testing.T, value any) string {
	t.Helper()
	raw, err := json.Marshal(value)
	require.NoError(t, err)
	return string(raw)
}

func TestNativeResponsesClientRecognisesCodexTurns(t *testing.T) {
	gin.SetMode(gin.TestMode)
	contextWithAgent := func(agent string) *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		c.Request.Header.Set("User-Agent", agent)
		return c
	}
	state := &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol", PreviousResponseID: "resp_previous"}
	assert.True(t, nativeResponsesClient(contextWithAgent("OpenAI/Python"), state))
	plain := &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol", Input: json.RawMessage(`"hi"`)}
	assert.True(t, nativeResponsesClient(contextWithAgent("codex_cli_rs/0.154.0 (Mac OS 26.5.0; arm64)"), plain))
	assert.False(t, nativeResponsesClient(contextWithAgent("OpenAI/Python 2.3.0"), plain), "ordinary clients keep the chat conversion")

	sdk := contextWithAgent("OpenAI/Python 2.3.0")
	assert.True(t, nativeResponsesClient(sdk, &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol",
		ClientMetadata: json.RawMessage(`{"x-codex-turn-metadata":"{}","thread_id":"t"}`)}))
	assert.True(t, nativeResponsesClient(sdk, &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol",
		Input: json.RawMessage(`[{"type":"additional_tools","role":"developer","tools":[]},{"type":"message","role":"user","content":"hi"}]`)}))
	assert.True(t, nativeResponsesClient(sdk, &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol",
		Tools: json.RawMessage(`[{"type":"function","name":"shell"},{"type":"namespace","name":"mcp__docs"}]`)}))
	assert.False(t, nativeResponsesClient(sdk, &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol",
		Tools: json.RawMessage(`[{"type":"function","name":"lookup"}]`), ClientMetadata: json.RawMessage(`{"thread_id":"t"}`)}))
}

func TestPlatformClaudeNativeMessagesPreserveRequestAndSSE(t *testing.T) {
	old := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = old })
	body := `{"model":"claude-opus-5-5","max_tokens":512,"stream":true,"context_management":{"edits":[]},"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"call","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"aGVsbG8="}}]}]}]}`
	frames := "event: message_start\ndata: " + `{"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":8,"cache_read_input_tokens":3,"output_tokens":0}}}` +
		"\n\nevent: content_block_start\ndata: " + `{"type":"content_block_start","index":0,"content_block":{"type":"compaction","content":"summary"}}` +
		"\n\nevent: message_delta\ndata: " + `{"type":"message_delta","delta":{"stop_reason":"compaction"},"usage":{"output_tokens":2}}` +
		"\n\nevent: message_stop\ndata: " + `{"type":"message_stop"}` + "\n\n"
	for _, tc := range []struct {
		name   string
		status int
		compat bool
		reply  string
	}{
		{"complete", 200, false, frames}, {"interrupted", 200, false, strings.Split(frames, "event: message_stop")[0]},
		{"stream error", 200, false, "event: error\ndata: " + `{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long"}}` + "\n\n"},
		{"not supported before dispatch", 404, true, "{}"}, {"ordinary 404", 404, false, `{"type":"error","error":{"type":"not_found_error","message":"missing"}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "/v1/messages", r.URL.Path)
				assert.Equal(t, "2023-06-01", r.Header.Get("Anthropic-Version"))
				assert.Equal(t, "compact-test", r.Header.Get("Anthropic-Beta"))
				raw, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.Equal(t, body, string(raw))
				if tc.status == 200 {
					w.Header().Set("Content-Type", "text/event-stream")
				}
				if tc.compat {
					w.Header().Set("X-Platform-Messages-Compatibility", "chat")
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.reply)
			}))
			defer server.Close()
			c, rec, info := platformResponsesContext(true, server.URL)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages?beta=true", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Request.Header.Set("Anthropic-Beta", "compact-test")
			info.RelayFormat = relaytypes.RelayFormatClaude
			info.DisablePing = true
			usage, err := platformClaudeMessages(c, info)
			if tc.name == "complete" {
				require.Nil(t, err)
				require.NotNil(t, usage)
				assert.Equal(t, 8, usage.PromptTokens)
				assert.Equal(t, 2, usage.CompletionTokens)
				assert.Equal(t, 3, usage.PromptTokensDetails.CachedTokens)
				assert.Equal(t, frames, rec.Body.String())
				return
			}
			assert.Nil(t, usage)
			if tc.compat {
				assert.Nil(t, err)
				assert.False(t, c.Writer.Written())
				return
			}
			require.NotNil(t, err)
			assert.True(t, relaytypes.IsSkipRetryError(err))
			if tc.name == "stream error" {
				assert.True(t, c.GetBool("platform_claude_error_forwarded"))
				assert.Equal(t, tc.reply, rec.Body.String())
			}
		})
	}
}

// The platform's chat stream may refuse a converted turn in its first frame (HTTP 200 is only the
// envelope). A Messages client has heard nothing yet and gets the status the frame names with Anthropic's
// error type, not 502; a Responses stream fails in-stream with the platform's own code and status.
func TestConvertedStreamsAnswerAFirstFrameRefusalWithItsStatus(t *testing.T) {
	old := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = old })
	frame := func(status int, errType, message string) string {
		return "data: " + mustJSON(t, map[string]any{"error": map[string]any{"type": errType, "code": errType, "message": message}, "status": status}) + "\n\n"
	}
	for _, tc := range []struct {
		name, reply, wantType string
		status                int
	}{
		{"rate limited", frame(429, "rate_limit_exceeded", "上游繁忙"), "rate_limit_error", 429},
		{"context overflow without status", "data: " + `{"error":{"type":"upstream_error","message":"prompt is too long: 1153638 tokens > 1000000 maximum"}}` + "\n\n", "invalid_request_error", 400},
		{"no status", "data: " + `{"error":{"type":"upstream_error","message":"broken"}}` + "\n\n", "api_error", 502},
	} {
		t.Run("messages "+tc.name, func(t *testing.T) {
			server, _ := platformChatServer(t, "text/event-stream", tc.reply)
			c, _, info := platformResponsesContext(true, server.URL)
			info.RelayFormat = relaytypes.RelayFormatClaude
			info.DisablePing = true
			resp, err := http.Get(server.URL)
			require.NoError(t, err)
			_, apiErr := openaichannel.OaiStreamHandler(c, info, resp)
			require.NotNil(t, apiErr)
			assert.Equal(t, tc.status, apiErr.StatusCode)
			assert.Equal(t, tc.wantType, apiErr.ToClaudeError().Type)
			assert.False(t, c.Writer.Written())
		})
	}
	t.Run("responses", func(t *testing.T) {
		server, _ := platformChatServer(t, "text/event-stream", frame(400, "invalid_request_error", "Penalty is not enabled for this model"))
		c, recorder, info := platformResponsesContext(true, server.URL)
		info.DisablePing = true
		adaptor := &openaichannel.Adaptor{}
		adaptor.Init(info)
		_, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(true))
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
		assert.Equal(t, "invalid_request_error", apiErr.ToOpenAIError().Type)
		assert.Contains(t, recorder.Body.String(), "event: response.failed")
		assert.Contains(t, recorder.Body.String(), `"code":"invalid_request_error"`)
		assert.NotContains(t, recorder.Body.String(), "server_error")
	})
}

// Since the platform holds a chat stream's headers until its first bytes, a refusal before the answer arrives as
// the real status with an OpenAI error body. Each portal protocol passes that status on in its own shape and does
// not dispatch the turn again; Claude Code reads Anthropic's types (400 / 429 / 529).
func TestPlatformChatRefusalBeforeTheAnswerKeepsItsStatus(t *testing.T) {
	for _, tc := range []struct {
		status   int
		wantType string
	}{{400, "invalid_request_error"}, {429, "rate_limit_error"}, {529, "overloaded_error"}, {402, "billing_error"}} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(`{"error":{"type":"upstream_error","code":"upstream_error","message":"prompt is too long: 1153638 tokens > 1000000 maximum"}}`))
		}))
		c, recorder, info := platformResponsesContext(true, server.URL)
		adaptor := &openaichannel.Adaptor{}
		adaptor.Init(info)
		_, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(true))
		server.Close()
		require.NotNil(t, apiErr)
		assert.Equal(t, tc.status, apiErr.StatusCode, "responses")
		assert.True(t, relaytypes.IsSkipRetryError(apiErr), "the platform is not asked twice")
		assert.Empty(t, recorder.Body.String())

		claude := platformConvertedClaudeRefusal(apiErr)
		assert.Equal(t, tc.status, claude.StatusCode, "messages")
		assert.Equal(t, tc.wantType, claude.ToClaudeError().Type)
		assert.Contains(t, claude.ToClaudeError().Message, "prompt is too long")
		assert.True(t, relaytypes.IsSkipRetryError(claude))
	}
}

// After eight seconds without a first token the platform commits the stream and sends keepalive comments. A stream
// converted here passes them on, so the client's idle timer sees bytes; the answer that follows is converted as usual.
func TestConvertedPlatformStreamPassesKeepalivesOn(t *testing.T) {
	old := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = old })
	server, _ := platformChatServer(t, "text/event-stream", ": keepalive\n\n"+strings.Join([]string{
		`data: {"id":"c","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}`,
		`data: {"id":"c","object":"chat.completion.chunk","created":1,"model":"m","choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}`,
		`data: [DONE]`, ``}, "\n\n"))
	c, recorder, info := platformResponsesContext(true, server.URL)
	info.DisablePing = true
	adaptor := &openaichannel.Adaptor{}
	adaptor.Init(info)
	_, apiErr := platformResponsesViaChat(c, info, adaptor, platformResponsesRequest(true))
	require.Nil(t, apiErr)
	body := recorder.Body.String()
	assert.True(t, strings.HasPrefix(body, ": keepalive\n\n"), body)
	assert.Equal(t, 1, strings.Count(body, ": keepalive"))
	assert.Contains(t, body, "response.completed")
}
