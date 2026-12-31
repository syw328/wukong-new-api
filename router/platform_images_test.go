// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package router

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	settingconfig "github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const imageCompatibilityCatalog = `[
 {"id":"gpt-image-2","type":"image","available":true,"parameters":[{"name":"size","required":true,"options":[{"value":"auto","is_default":true},{"value":"1024x1024"}]},{"name":"quality","options":[{"value":"auto","is_default":true},{"value":"high"}]},{"name":"images","max":8}]},
 {"id":"gpt-image-2-guan","type":"image","available":true,"parameters":[{"name":"size","options":[{"value":"auto","is_default":true},{"value":"1024x1024"}]},{"name":"quality","options":[{"value":"auto","is_default":true}]}]},
 {"id":"gpt-image-2.5","type":"image","available":true,"parameters":[{"name":"version","required":true,"options":[{"value":"flare","is_default":true}]},{"name":"aspect_ratio","options":[{"value":"auto","is_default":true},{"value":"1:1"},{"value":"3:2"}]},{"name":"resolution","options":[{"value":"auto","is_default":true},{"value":"1K"},{"value":"2K"},{"value":"4K"}]}]},
 {"id":"gemini-3-pro-image-preview","type":"image","available":true,"parameters":[{"name":"aspect_ratio","required":true,"options":[{"value":"auto","is_default":true},{"value":"1:1"},{"value":"3:2"}]}]},
 {"id":"gemini-3-pro-image-preview-guan","type":"image","available":true,"parameters":[{"name":"aspectRatio","required":true,"options":[{"value":"1:1","is_default":true},{"value":"3:2"}]},{"name":"imageSize","required":true,"options":[{"value":"1K","is_default":true},{"value":"2K"},{"value":"4K"}]}]},
 {"id":"gpt-image-2.5-guan","type":"image","available":true,"parameters":[{"name":"images","max":8}]},
 {"id":"gemini-3.1-flash-image-preview","type":"image","available":true,"parameters":[{"name":"images","max":8}]},
 {"id":"gemini-3.1-flash-image-preview-guan","type":"image","available":true,"parameters":[{"name":"images","max":8}]},
 {"id":"doubao-seedream-5-0-260128","type":"image","available":true,"parameters":[{"name":"size","options":[{"value":"2K","is_default":true},{"value":"3K"},{"value":"4K"}]},{"name":"aspect_ratio","options":[{"value":"auto","is_default":true},{"value":"1:1"},{"value":"3:2"}]},{"name":"web_search"}]},
 {"id":"doubao-seedream-5-5-261028","type":"image","available":true,"parameters":[{"name":"size","options":[{"value":"2K","is_default":true},{"value":"1.5K"},{"value":"1K"}]},{"name":"aspect_ratio","options":[{"value":"auto","is_default":true},{"value":"1:1"}]},{"name":"images","max":10}]},
 {"id":"audio-fixture","type":"audio","available":true,"parameters":[]},
 {"id":"kling-v3-video","type":"video","available":true,"parameters":[{"name":"duration","options":[{"value":5,"is_default":true}]}]}
]`

type platformImageTest struct {
	server         *httptest.Server
	engine         *gin.Engine
	mu             sync.Mutex
	statusReads    int
	modality       string
	submissions    int
	quotes         int
	uploads        int
	requests       map[string]map[string]any
	quoted         map[string]any
	png            []byte
	fail           bool
	catalogDown    bool
	immediate      bool
	rejectQuote    string
	awaitingReview bool
	cancelRead     context.CancelFunc
}

func newPlatformImageTest(t *testing.T) *platformImageTest {
	t.Helper()
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	// An optional, disposable database exercises the same HTTP/billing cases on
	// the deployment's actual database engine. Never point this at business data.
	if dsn := os.Getenv("PLATFORM_IMAGES_TEST_DSN"); dsn != "" {
		previous, err := model.DB.DB()
		require.NoError(t, err)
		require.NoError(t, previous.Close())
		t.Setenv("SQL_DSN", dsn)
		require.NoError(t, model.InitDB())
		model.LOG_DB = model.DB
		require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.Token{}, &model.Ability{}))
	}
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Task{}, &model.Log{}, &model.UserOAuthBinding{}, &model.UserSubscription{}))
	previousRegistry := jsplugin.DefaultRegistry
	previousMemoryCache, previousBatch, previousLog := common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled
	previousSecret, previousAddress := common.CryptoSecret, system_setting.ServerAddress
	previousPoll := service.GetTaskAdaptorFunc
	previousQueryLimit := constant.TaskQueryLimit
	constant.TaskQueryLimit = 100
	previousExpressions := billing_setting.GetPluginBillingExprCopy()
	common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled = false, false, true
	common.CryptoSecret = "fixture-artifact-secret"
	system_setting.ServerAddress = "https://images.example/api/open-platform"
	service.GetTaskAdaptorFunc = func(platform constant.TaskPlatform) service.TaskPollingAdaptor { return relay.GetTaskAdaptor(platform) }
	t.Cleanup(func() {
		jsplugin.DefaultRegistry = previousRegistry
		common.MemoryCacheEnabled, common.BatchUpdateEnabled, common.LogConsumeEnabled = previousMemoryCache, previousBatch, previousLog
		common.CryptoSecret, system_setting.ServerAddress = previousSecret, previousAddress
		service.GetTaskAdaptorFunc = previousPoll
		constant.TaskQueryLimit = previousQueryLimit
		encoded, err := common.Marshal(previousExpressions)
		require.NoError(t, err)
		require.NoError(t, settingconfig.GlobalConfig.LoadFromDB(map[string]string{billing_setting.PluginBillingExprOption: string(encoded)}))
	})
	fixture := &platformImageTest{requests: make(map[string]map[string]any)}
	var encoded bytes.Buffer
	require.NoError(t, png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 16, 16))))
	fixture.png = encoded.Bytes()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if request.URL.Path == "/api/developer/platform-catalog" {
			if fixture.catalogDown {
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = io.WriteString(w, `{"success":false}`)
				return
			}
			// Real media catalogs mix image models with tools that use integer enum values.
			catalog := strings.TrimSuffix(imageCompatibilityCatalog, "]") +
				`,{"id":"tool-image-enhance","type":"image","available":true,"parameters":[{"name":"scale_factor","options":[{"value":2,"is_default":true}]}]}]`
			_, _ = io.WriteString(w, `{"success":true,"data":{"models":`+catalog+`}}`)
			return
		}
		assert.Equal(t, "fixture-relay-secret-01234567890123456789", request.Header.Get("X-Platform-Relay-Secret"))
		assert.Equal(t, "platform-alice", request.Header.Get("X-Platform-User-Id"))
		assert.Equal(t, "Bearer fixture-service-key", request.Header.Get("Authorization"))
		fixture.mu.Lock()
		defer fixture.mu.Unlock()
		switch {
		case request.Method == http.MethodPost && request.URL.Path == "/v1/media/image-references":
			fixture.uploads++
			require.NoError(t, request.ParseMultipartForm(1<<20))
			defer request.MultipartForm.RemoveAll()
			require.Len(t, request.MultipartForm.File["image"], 1)
			file, err := request.MultipartForm.File["image"][0].Open()
			require.NoError(t, err)
			defer file.Close()
			raw, err := io.ReadAll(file)
			require.NoError(t, err)
			assert.Equal(t, fixture.png, raw)
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"images":["https://images.example/uploads/fixture.png"]}`)
		case request.URL.Path == "/v1/media/quotes":
			fixture.quotes++
			fixture.quoted = nil
			require.NoError(t, common.DecodeJson(request.Body, &fixture.quoted))
			_, _ = io.WriteString(w, `{"authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`)
		case request.Method == http.MethodPost && request.URL.Path == "/v1/media/generations":
			if fixture.rejectQuote != "" {
				w.WriteHeader(http.StatusConflict)
				_, _ = fmt.Fprintf(w, `{"error":{"code":%q,"type":%q,"message":"Get a new quote"}}`, fixture.rejectQuote, fixture.rejectQuote)
				return
			}
			fixture.submissions++
			var input map[string]any
			require.NoError(t, common.DecodeJson(request.Body, &input))
			fixture.requests[input["model"].(string)] = input
			assert.Equal(t, .4, input["authorization_max"])
			assert.Equal(t, "signed-fixture-quote", input["authorization_token"])
			assert.Equal(t, "fixture-book", input["confirmed_price_book_id"])
			if fixture.immediate {
				_, _ = fmt.Fprintf(w, `{"id":"act_%d","status":"completed","modality":"image","billing":{"state":"settled","charged":0.12}}`, fixture.submissions)
				return
			}
			_, _ = fmt.Fprintf(w, `{"id":"act_%d","status":"processing","modality":"image","billing":{"state":"pending"}}`, fixture.submissions)
		case strings.HasSuffix(request.URL.Path, "/content"):
			// The compatibility bridge reads the bytes itself, so it never offers the platform a redirect-following client.
			assert.Empty(t, request.Header.Get("X-Platform-Client-User-Agent"))
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(fixture.png)
		case request.Method == http.MethodGet && strings.HasPrefix(request.URL.Path, "/v1/media/generations/"):
			fixture.statusReads++
			assert.Equal(t, "1", request.Header.Get("X-Platform-Media-Watch"))
			id := strings.TrimPrefix(request.URL.Path, "/v1/media/generations/")
			status, charge := "completed", .12
			if fixture.awaitingReview {
				_, _ = fmt.Fprintf(w, `{"id":%q,"status":"unknown","billing":{"state":"pending","charged":null}}`, id)
				return
			}
			if fixture.fail {
				status, charge = "failed", 0
			}
			kind := fixture.modality
			if kind == "" {
				kind = "image"
			}
			_, _ = fmt.Fprintf(w, `{"id":%q,"status":%q,"modality":%q,"billing":{"state":"settled","charged":%v}}`, id, status, kind, charge)
		default:
			http.NotFound(w, request)
		}
	}))
	t.Cleanup(upstream.Close)
	previousFetch := *system_setting.GetFetchSetting()
	_, fixturePort, _ := strings.Cut(upstream.URL, "127.0.0.1:")
	system_setting.GetFetchSetting().AllowPrivateIp = true
	system_setting.GetFetchSetting().AllowedPorts = []string{fixturePort}
	t.Cleanup(func() { *system_setting.GetFetchSetting() = previousFetch })
	t.Setenv("PLATFORM_RELAY_SECRET", "fixture-relay-secret-01234567890123456789")
	t.Setenv("PLATFORM_RELAY_OAUTH_PROVIDER_ID", "1")
	t.Setenv("PLATFORM_RELAY_CHANNEL_IDS", "1")
	t.Setenv("PLATFORM_MEDIA_BASE_URL", upstream.URL)
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previousOrigin := common.OptionMap["PlatformPublicBaseURL"]
	common.OptionMap["PlatformPublicBaseURL"] = upstream.URL
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap["PlatformPublicBaseURL"] = previousOrigin
		if previousOptions == nil {
			common.OptionMap = nil
		}
		common.OptionMapRWMutex.Unlock()
	})
	var catalog []struct {
		ID string `json:"id"`
	}
	require.NoError(t, common.UnmarshalJsonStr(imageCompatibilityCatalog, &catalog))
	names, mapping, expressions := make([]string, 0, len(catalog)), make(map[string]string), make(map[string]string)
	for _, item := range catalog {
		names = append(names, item.ID)
		mapping[item.ID] = "platform-media:" + item.ID
		expressions["platform-media::platform-media:"+item.ID] = `tier("platform", u("platform_credits") * 1)`
	}
	encodedNames, err := common.Marshal(names)
	require.NoError(t, err)
	source, err := plugins.Source("platform-media")
	require.NoError(t, err)
	source = strings.Replace(source, `const PLATFORM_MODELS = ["__platform_media__"];`, "const PLATFORM_MODELS = "+string(encodedNames)+";", 1)
	jsplugin.DefaultRegistry = jsplugin.NewRegistry()
	_, err = jsplugin.DefaultRegistry.RegisterFactory(source, jsplugin.Options{Key: "platform-media"})
	require.NoError(t, err)
	encodedMapping, err := common.Marshal(mapping)
	require.NoError(t, err)
	mappingText := string(encodedMapping)
	settingText := `{"task_plugin_key":"platform-media"}`
	encodedExpressions, err := common.Marshal(expressions)
	require.NoError(t, err)
	require.NoError(t, settingconfig.GlobalConfig.LoadFromDB(map[string]string{billing_setting.PluginBillingExprOption: string(encodedExpressions)}))
	for _, user := range []model.User{{Id: 7, Username: "imagesalice", Status: common.UserStatusEnabled, Group: "default", Quota: 5_000_000}, {Id: 8, Username: "imagesbob", Status: common.UserStatusEnabled, Group: "default", Quota: 5_000_000}} {
		user.AffCode = user.Username
		require.NoError(t, model.DB.Create(&user).Error)
		require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: user.Username, Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)
	}
	require.NoError(t, model.DB.Create(&model.UserOAuthBinding{UserId: 7, ProviderId: 1, ProviderUserId: "platform-alice"}).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: 7, Key: "imagesrestricted", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: "gpt-image-2.5"}).Error)
	channels := []model.Channel{
		{Id: 1, Type: constant.ChannelTypeOpenAI, Name: "platform-chat", Status: common.ChannelStatusEnabled, Key: "fixture-service-key", BaseURL: &upstream.URL, Models: "chat-test", Group: "default"},
		{Id: 2, Type: constant.ChannelTypeTaskPlugin, Name: "platform-media", Status: common.ChannelStatusEnabled, Key: "fixture-service-key", BaseURL: &upstream.URL, Models: strings.Join(names, ","), ModelMapping: &mappingText, Group: "default", Setting: &settingText},
	}
	for _, channel := range channels {
		require.NoError(t, model.DB.Create(&channel).Error)
		for name := range strings.SplitSeq(channel.Models, ",") {
			require.NoError(t, model.DB.Create(&model.Ability{Group: "default", Model: name, ChannelId: channel.Id, Enabled: true}).Error)
		}
	}
	service.InitHttpClient()
	engine := gin.New()
	engine.Use(middleware.BodyStorageCleanup())
	engine.Use(func(c *gin.Context) {
		if c.Request.Method == http.MethodGet && strings.HasPrefix(c.Request.URL.Path, "/v1/media/generations/") {
			if fixture.cancelRead != nil {
				fixture.cancelRead()
			}
		}
		c.Next()
	})
	engine.GET("/api/platform-catalog", controller.GetPlatformCatalog)
	SetRelayRouter(engine)
	SetVideoRouter(engine)
	SetTaskRouter(engine)
	engine.NoRoute(SetPluginRouter(engine), func(c *gin.Context) { c.Status(http.StatusNotFound) })
	fixture.server = httptest.NewServer(engine)
	fixture.engine = engine
	t.Cleanup(fixture.server.Close)
	return fixture
}

func (fixture *platformImageTest) generate(t *testing.T, input, key, token string) (int, http.Header, []byte) {
	t.Helper()
	request, err := http.NewRequest(http.MethodPost, fixture.server.URL+"/v1/images/generations", strings.NewReader(input))
	require.NoError(t, err)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Idempotency-Key", key)
	response, err := fixture.server.Client().Do(request)
	require.NoError(t, err)
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	return response.StatusCode, response.Header, body
}

func TestPlatformImageModelsIncludePluginBillingAndRespectKeyScope(t *testing.T) {
	fixture := newPlatformImageTest(t)
	customerModels := []string{"gpt-image-2", "gpt-image-2.5", "gpt-image-2.5-guan",
		"gemini-3-pro-image-preview", "gemini-3-pro-image-preview-guan", "gemini-3.1-flash-image-preview", "gemini-3.1-flash-image-preview-guan"}
	require.NoError(t, model.DB.Create(&model.Token{UserId: 7, Key: "imagescustomer", Status: common.TokenStatusEnabled,
		ExpiredTime: -1, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: strings.Join(customerModels, ",")}).Error)
	for _, item := range []struct {
		token string
		names []string
	}{
		{"imagescustomer", customerModels},
		{"imagesrestricted", []string{"gpt-image-2.5"}},
	} {
		request := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		request.Header.Set("Authorization", "Bearer "+item.token)
		response := httptest.NewRecorder()
		fixture.engine.ServeHTTP(response, request)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var result struct {
			Data []struct{ ID string } `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
		names := make([]string, 0, len(result.Data))
		for _, row := range result.Data {
			names = append(names, row.ID)
		}
		assert.ElementsMatch(t, item.names, names)
	}
}

func (fixture *platformImageTest) edit(t *testing.T, key, token, prompt string, img []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	require.NoError(t, form.WriteField("model", "gpt-image-2"))
	require.NoError(t, form.WriteField("prompt", prompt))
	require.NoError(t, form.WriteField("n", "1"))
	file, err := form.CreateFormFile("image[]", "ref.png")
	require.NoError(t, err)
	_, err = file.Write(img)
	require.NoError(t, err)
	require.NoError(t, form.Close())
	request := httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
	request.Header.Set("Content-Type", form.FormDataContentType())
	request.Header.Set("User-Agent", "python-requests/2.32.3")
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Idempotency-Key", key)
	response := httptest.NewRecorder()
	fixture.engine.ServeHTTP(response, request)
	return response
}

func TestPlatformImageEditStagesReferenceAndSettlesOnce(t *testing.T) {
	fixture := newPlatformImageTest(t)
	first := fixture.edit(t, "fixture-edit-1", "imagesalice", "Make the square blue", fixture.png)
	require.Equal(t, http.StatusOK, first.Code, first.Body.String())
	var response struct {
		Data []struct {
			Base64 string `json:"b64_json"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(first.Body.Bytes(), &response))
	require.Len(t, response.Data, 1)
	assert.Equal(t, base64.StdEncoding.EncodeToString(fixture.png), response.Data[0].Base64)
	assert.NotEmpty(t, first.Header().Get("X-Task-Id"))
	retry := fixture.edit(t, "fixture-edit-1", "imagesalice", "Make the square blue", fixture.png)
	require.Equal(t, http.StatusOK, retry.Code, retry.Body.String())
	assert.Equal(t, "true", retry.Header().Get("Idempotent-Replayed"))
	assert.Equal(t, first.Header().Get("X-Task-Id"), retry.Header().Get("X-Task-Id"))
	changedFile := append(bytes.Clone(fixture.png), 0)
	changed := fixture.edit(t, "fixture-edit-1", "imagesalice", "Make the square blue", changedFile)
	assert.Equal(t, http.StatusConflict, changed.Code, changed.Body.String())
	conflict := fixture.edit(t, "fixture-edit-1", "imagesalice", "Make the square green", fixture.png)
	assert.Equal(t, http.StatusConflict, conflict.Code, conflict.Body.String())
	forbidden := fixture.edit(t, "fixture-edit-2", "imagesrestricted", "Make the square blue", fixture.png)
	assert.Equal(t, http.StatusForbidden, forbidden.Code, forbidden.Body.String())
	assert.Equal(t, 1, fixture.submissions)
	assert.Equal(t, 1, fixture.quotes)
	assert.Equal(t, 1, fixture.uploads)
	assert.Equal(t, []any{"https://images.example/uploads/fixture.png"}, fixture.requests["gpt-image-2"]["params"].(map[string]any)["images"])
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 5_000_000, user.Quota)
	assert.Equal(t, 60_000, user.UsedQuota)
}

func TestPlatformImageEditAcceptsReferenceURLs(t *testing.T) {
	fixture := newPlatformImageTest(t)
	edit := func(input string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/v1/images/edits", strings.NewReader(input))
		request.Header.Set("Authorization", "Bearer imagesalice")
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		fixture.engine.ServeHTTP(response, request)
		return response
	}
	masked := edit(`{"model":"gpt-image-2","prompt":"edit","images":[{"image_url":"https://example.com/ref.png"}],"mask":{"image_url":"https://example.com/mask.png"}}`)
	require.Equal(t, http.StatusBadRequest, masked.Code, masked.Body.String())
	empty := edit(`{"model":"gpt-image-2","prompt":"edit"}`)
	require.Equal(t, http.StatusBadRequest, empty.Code, empty.Body.String())
	edited := edit(`{"model":"gpt-image-2","prompt":"edit","images":[{"image_url":"https://example.com/ref.png"}]}`)
	require.Equal(t, http.StatusOK, edited.Code, edited.Body.String())
	assert.Equal(t, 0, fixture.uploads)
	assert.Equal(t, 1, fixture.submissions)
	assert.Equal(t, []any{"https://example.com/ref.png"}, fixture.requests["gpt-image-2"]["params"].(map[string]any)["images"])
}

func TestPlatformSeedreamEditsHonorPublishedReferenceLimit(t *testing.T) {
	fixture := newPlatformImageTest(t)
	for _, count := range []int{10, 11} {
		images := make([]string, count)
		for i := range images {
			images[i] = fmt.Sprintf("https://example.com/ref-%d.png", i)
		}
		body, err := common.Marshal(map[string]any{"model": "doubao-seedream-5-5-261028", "prompt": "combine", "image": images})
		require.NoError(t, err)
		request := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(body))
		request.Header.Set("Authorization", "Bearer imagesalice")
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		fixture.engine.ServeHTTP(response, request)
		if count == 10 {
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())
			got := fixture.requests["doubao-seedream-5-5-261028"]["params"].(map[string]any)["images"]
			assert.Equal(t, images[9], got.([]any)[9])
		} else {
			assert.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
		}
	}
	assert.Equal(t, 1, fixture.quotes)
	assert.Equal(t, 1, fixture.submissions)
}

func TestPlatformImageImmediateResultSettlesOnceWithoutStatusRead(t *testing.T) {
	fixture := newPlatformImageTest(t)
	fixture.immediate = true
	input := `{"model":"gpt-image-2","prompt":"A red square on white","size":"1024x1024","n":1}`
	for range 2 {
		status, _, body := fixture.generate(t, input, "fixture-immediate", "imagesalice")
		require.Equal(t, http.StatusOK, status, string(body))
		assert.Contains(t, string(body), base64.StdEncoding.EncodeToString(fixture.png))
	}
	assert.Equal(t, 1, fixture.submissions)
	assert.Equal(t, 1, fixture.quotes)
	assert.Zero(t, fixture.statusReads)
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 60_000, user.UsedQuota)
}

func TestPlatformImagesCompatibilityGeneratesSixModelsAndSettlesOnce(t *testing.T) {
	fixture := newPlatformImageTest(t)
	for index, item := range []struct {
		name     string
		expected map[string]any
	}{
		{"gpt-image-2", map[string]any{"size": "1024x1024", "quality": "auto"}},
		{"gpt-image-2-guan", map[string]any{"size": "1024x1024", "quality": "auto"}},
		{"gpt-image-2.5", map[string]any{"aspect_ratio": "1:1", "resolution": "1K", "version": "flare"}},
		{"gemini-3-pro-image-preview", map[string]any{"aspect_ratio": "1:1"}},
		{"gemini-3-pro-image-preview-guan", map[string]any{"aspectRatio": "1:1", "imageSize": "1K"}},
		{"doubao-seedream-5-0-260128", map[string]any{"aspect_ratio": "1:1", "size": "2K"}},
	} {
		t.Run(item.name, func(t *testing.T) {
			input := fmt.Sprintf(`{"model":%q,"prompt":"A red square on white","size":"1024x1024","quality":"standard","n":1}`, item.name)
			key := fmt.Sprintf("fixture-image-%d", index)
			status, headers, body := fixture.generate(t, input, key, "imagesalice")
			require.Equal(t, http.StatusOK, status, string(body))
			var response struct {
				Created int64 `json:"created"`
				Data    []struct {
					Base64 string `json:"b64_json"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(body, &response))
			require.Len(t, response.Data, 1)
			decoded, err := base64.StdEncoding.DecodeString(response.Data[0].Base64)
			require.NoError(t, err)
			assert.Equal(t, fixture.png, decoded)
			assert.Positive(t, response.Created)
			assert.Equal(t, item.expected, fixture.requests[item.name]["params"])
			assert.NotEmpty(t, headers.Get("X-Task-Id"))
			fixture.catalogDown = true
			status, replayHeaders, replayBody := fixture.generate(t, input, key, "imagesalice")
			fixture.catalogDown = false
			require.Equal(t, http.StatusOK, status, string(replayBody))
			assert.Equal(t, "true", replayHeaders.Get("Idempotent-Replayed"))
			assert.Equal(t, headers.Get("X-Task-Id"), replayHeaders.Get("X-Task-Id"))
		})
	}
	assert.Equal(t, 6, fixture.submissions)
	assert.Equal(t, 6, fixture.quotes)
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 5_000_000, user.Quota, "the platform wallet mirror is refreshed from its authority, never locally reserved")
	assert.Equal(t, 6*60_000, user.UsedQuota, "usage logs must still settle to measured platform cost once")
}

func TestPlatformImagesCompatibilityForwardsSeedreamReferences(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const modelName = "doubao-seedream-5-5-261028"
	references := make([]any, 10)
	for index := range references {
		references[index] = fmt.Sprintf("https://example.com/ref-%d.png", index)
	}
	for _, item := range []struct {
		field string
		count int
	}{
		{"image", 1},
		{"image", 2},
		{"images", 10},
	} {
		input := map[string]any{"model": modelName, "prompt": "Combine the references", "size": "1K"}
		input[item.field] = references[:item.count]
		if item.count == 1 {
			input[item.field] = references[0]
		}
		body, err := common.Marshal(input)
		require.NoError(t, err)
		status, _, response := fixture.generate(t, string(body), fmt.Sprintf("fixture-seedream-%d", item.count), "imagesalice")
		require.Equal(t, http.StatusOK, status, string(response))
		assert.Equal(t, references[:item.count], fixture.requests[modelName]["params"].(map[string]any)["images"])
	}
	body, err := common.Marshal(map[string]any{
		"model": modelName, "prompt": "Combine the references", "images": append(references, "https://example.com/extra.png"),
	})
	require.NoError(t, err)
	status, _, response := fixture.generate(t, string(body), "fixture-seedream-too-many", "imagesalice")
	assert.Equal(t, http.StatusBadRequest, status, string(response))
	assert.Equal(t, 3, fixture.quotes)
	assert.Equal(t, 3, fixture.submissions)
	for _, same := range []bool{true, false} {
		other := references[1]
		if same {
			other = references[0]
		}
		dual, err := common.Marshal(map[string]any{"model": modelName, "prompt": "edit", "image": references[0], "images": []any{other}})
		require.NoError(t, err)
		status, _, _ := fixture.generate(t, string(dual), fmt.Sprintf("fixture-dual-%t", same), "imagesalice")
		if same {
			assert.Equal(t, http.StatusOK, status)
		} else {
			assert.Equal(t, http.StatusBadRequest, status)
		}
	}
	assert.Equal(t, 4, fixture.submissions)
}

func TestPlatformImagesCompatibilityRejectsUnsafeRequestsAndPreservesOwnership(t *testing.T) {
	fixture := newPlatformImageTest(t)
	input := `{"model":"gpt-image-2","prompt":"A red square","response_format":"url"}`
	status, _, body := fixture.generate(t, input, "fixture-valid-image", "imagesalice")
	require.Equal(t, http.StatusOK, status, string(body))
	assert.Contains(t, string(body), `"url":"https://images.example/api/open-platform/v1/tasks/`)
	assert.Contains(t, string(body), "access=")
	for _, invalid := range []string{
		`{"model":"gpt-image-2","prompt":"x","n":0}`,
		`{"model":"gpt-image-2","prompt":"x","n":2}`,
		`{"model":"gpt-image-2","prompt":"x","n":18446744073686646784}`,
		`{"model":"gpt-image-2","prompt":"x","stream":true}`,
		`{"model":"gpt-image-2","prompt":"x","response_format":"bad"}`,
		`{"model":"gpt-image-2","prompt":"x","authorization_max":0}`,
		`{"model":"gemini-3-pro-image-preview-guan","prompt":"x","size":"bad"}`,
	} {
		status, _, response := fixture.generate(t, invalid, "fixture-rejected-image", "imagesalice")
		assert.Equal(t, http.StatusBadRequest, status, string(response))
	}
	status, _, response := fixture.generate(t, input, "fixture-valid-image", "imagesrestricted")
	assert.Equal(t, http.StatusForbidden, status, string(response))
	status, _, response = fixture.generate(t, strings.Replace(input, "A red square", "A blue square", 1), "fixture-valid-image", "imagesalice")
	assert.Equal(t, http.StatusConflict, status, string(response))
	status, _, response = fixture.generate(t, input, "fixture-valid-image", "imagesbob")
	assert.Equal(t, http.StatusForbidden, status, "an unbound user must not replay or pay as Alice: "+string(response))
	assert.Equal(t, 1, fixture.submissions)
	var bob model.User
	require.NoError(t, model.DB.First(&bob, 8).Error)
	assert.Equal(t, 5_000_000, bob.Quota)
}

func TestPlatformImagesCompatibilityRefundsConfirmedFailure(t *testing.T) {
	fixture := newPlatformImageTest(t)
	fixture.fail = true
	status, headers, body := fixture.generate(t, `{"model":"gpt-image-2","prompt":"fixture failure"}`, "fixture-failed-image", "imagesalice")
	require.Equal(t, http.StatusBadGateway, status, string(body))
	assert.Contains(t, string(body), "image_generation_failed")
	assert.NotEmpty(t, headers.Get("X-Task-Id"))
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 5_000_000, user.Quota)
	assert.Equal(t, 1, fixture.submissions)
}

func (fixture *platformImageTest) mediaCall(method, path, token, key, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer "+token)
	if method == http.MethodPost {
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Idempotency-Key", key)
	}
	request.Header.Set("Accept-Language", "zh-CN")
	response := httptest.NewRecorder()
	fixture.engine.ServeHTTP(response, request)
	return response
}

func TestCustomMediaKeyRejectsUnselectedModelsBeforeDispatch(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const policy = `{"version":2,"mode":"custom","default_strategy":"balanced","allowed_strategies":["balanced"],"model_rules":[{"model":"kling-v3-video","default_strategy":"balanced","allowed_strategies":["balanced"],"route_ids":["aaaaaaaaaaaaaaaaaaaaaaaa"],"route_order":"manual"}]}`
	// Pre-existing custom key without a stored model whitelist.
	key, err := model.GetTokenByKey("imagesalice", true)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(key).Update("routing_policy", policy).Error)
	call := fixture.mediaCall
	models := call(http.MethodGet, "/v1/models", "imagesalice", "", "")
	require.Equal(t, http.StatusOK, models.Code, models.Body.String())
	assert.Contains(t, models.Body.String(), "kling-v3-video")
	assert.NotContains(t, models.Body.String(), "gpt-image-2")
	const payload = `{"model":"kling-v3-video","prompt":"fixture","authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`
	for _, path := range []string{"/v1/media/quotes", "/v1/media/generations"} {
		rejected := call(http.MethodPost, path, "imagesalice", "custom-deny", strings.Replace(payload, "kling-v3-video", "gpt-image-2", 1))
		require.Equal(t, http.StatusForbidden, rejected.Code, rejected.Body.String())
		assert.Contains(t, rejected.Body.String(), "「自定义」里没选模型 gpt-image-2")
		assert.Contains(t, rejected.Body.String(), "API 密钥 → 编辑 → 自定义」勾选该模型和线路并保存")
		allowed := call(http.MethodPost, path, "imagesalice", "custom-allow", payload)
		require.Equal(t, http.StatusOK, allowed.Code, allowed.Body.String())
	}
	for _, path := range []string{"/v1/chat/completions", "/v1/images/generations"} {
		rejected := call(http.MethodPost, path, "imagesalice", "denied-direct", `{"model":"gpt-image-2","prompt":"fixture"}`)
		require.Equal(t, http.StatusForbidden, rejected.Code, rejected.Body.String())
		assert.Contains(t, rejected.Body.String(), "「自定义」里没选模型 gpt-image-2")
	}
	ordinary := call(http.MethodPost, "/v1/media/quotes", "imagesrestricted", "ordinary-limit", payload)
	require.Equal(t, http.StatusForbidden, ordinary.Code)
	assert.NotContains(t, ordinary.Body.String(), "自定义")
	assert.Equal(t, 1, fixture.quotes)
	assert.Equal(t, 1, fixture.submissions)
	assert.Contains(t, fixture.requests, "kling-v3-video")
	var task model.Task
	require.NoError(t, model.DB.Where("user_id = ?", 7).First(&task).Error)
	// Changing the allowed models cannot strand an accepted task.
	next := strings.Replace(policy, "kling-v3-video", "gpt-image-2", 1)
	require.NoError(t, model.DB.Model(key).Update("routing_policy", next).Error)
	receipt := call(http.MethodGet, "/v1/media/generations/"+task.TaskID, "imagesalice", "", "")
	require.Equal(t, http.StatusOK, receipt.Code, receipt.Body.String())
	assert.Contains(t, receipt.Body.String(), task.TaskID)
}

func TestPlatformImagesPinTheRequestedRouteOnlyWhenTheKeyAllowsIt(t *testing.T) {
	fixture := newPlatformImageTest(t)
	key, err := model.GetTokenByKey("imagesalice", true)
	require.NoError(t, err)
	route := strings.Repeat("a", 24)
	body := `{"model":"gpt-image-2","prompt":"fixture","route_id":"` + route + `"}`
	policy := func(allow bool) string {
		return fmt.Sprintf(`{"version":2,"mode":"automatic","default_strategy":"cheapest","allowed_strategies":["cheapest"],"allow_fixed_routes":%t,"model_rules":[]}`, allow)
	}
	require.NoError(t, model.DB.Model(key).Update("routing_policy", policy(false)).Error)
	rejected := fixture.mediaCall(http.MethodPost, "/v1/images/generations", "imagesalice", "pin-refused", body)
	require.Equal(t, http.StatusForbidden, rejected.Code, rejected.Body.String())
	assert.Contains(t, rejected.Body.String(), "key_routing_forbidden")
	assert.Contains(t, rejected.Body.String(), "未开启「允许调用时指定线路」")
	assert.Zero(t, fixture.quotes, "a refused pin never reaches pricing")
	// A key saved without a policy and a key that allows pinning both carry the route through quote and creation.
	for index, saved := range []string{"", policy(true)} {
		require.NoError(t, model.DB.Model(key).Update("routing_policy", saved).Error)
		status, _, raw := fixture.generate(t, body, fmt.Sprintf("pin-accepted-%d", index), "imagesalice")
		require.Equal(t, http.StatusOK, status, string(raw))
		assert.Equal(t, route, fixture.quoted["route_id"])
		assert.Equal(t, route, fixture.requests["gpt-image-2"]["route_id"])
	}
	assert.Equal(t, 2, fixture.submissions)
}

func TestPlatformMediaTaskReturnsSettledCharge(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const endpoint = "/v1/media/generations"
	call := fixture.mediaCall
	readTask := func(t *testing.T, response *httptest.ResponseRecorder, status, billingState string, charged any) string {
		t.Helper()
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var task struct {
			ID      string         `json:"id"`
			Status  string         `json:"status"`
			Billing map[string]any `json:"billing"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &task))
		assert.NotEmpty(t, task.ID)
		assert.Equal(t, status, task.Status)
		assert.Equal(t, map[string]any{"currency": "CREDITS", "state": billingState, "charged": charged}, task.Billing)
		return task.ID
	}
	const body = `{"model":"gpt-image-2","prompt":"fixture","authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`
	t.Run("successful task reports exact charge on repeated reads", func(t *testing.T) {
		id := readTask(t, call(http.MethodPost, endpoint, "imagesalice", "fixture-native-success", body), "processing", "pending", nil)
		assert.NotContains(t, fixture.requests["gpt-image-2"], "notify_url", "a request without a callback reaches the platform unchanged")
		denied := call(http.MethodGet, endpoint+"/"+id, "imagesbob", "", "")
		assert.Equal(t, http.StatusNotFound, denied.Code)
		assert.Zero(t, fixture.statusReads)
		for range 2 {
			assert.Equal(t, id, readTask(t, call(http.MethodGet, endpoint+"/"+id, "imagesalice", "", ""), "completed", "settled", .12))
		}
		assert.Equal(t, 1, fixture.statusReads, "the first authorized read settles the task, subsequent ones read locally")
		other := call(http.MethodGet, endpoint+"/"+id, "imagesbob", "", "")
		assert.Equal(t, http.StatusNotFound, other.Code, other.Body.String())
		assert.NotContains(t, other.Body.String(), `"charged"`)
	})
	t.Run("confirmed failure reports zero charge", func(t *testing.T) {
		fixture.fail = true
		notified := strings.Replace(body, `"prompt":"fixture"`, `"prompt":"fixture","notify_url":"https://hooks.example.com/media"`, 1)
		id := readTask(t, call(http.MethodPost, endpoint, "imagesalice", "fixture-native-failed", notified), "processing", "pending", nil)
		assert.Equal(t, "https://hooks.example.com/media", fixture.requests["gpt-image-2"]["notify_url"], "the portal passes the callback on")
		assert.Equal(t, id, readTask(t, call(http.MethodGet, endpoint+"/"+id, "imagesalice", "", ""), "failed", "settled", 0.0))
	})
	assert.Equal(t, 2, fixture.submissions)
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 60_000, user.UsedQuota)
}

// The platform knows its own task IDs only, never the ones this gateway hands to callers.
func TestPlatformMediaSourceTaskUsesPlatformID(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const endpoint = "/v1/media/generations"
	body := func(params string) string {
		return `{"model":"kling-v3-video","params":` + params + `,"authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`
	}
	sent := func(path, token, key, params string) any {
		t.Helper()
		response := fixture.mediaCall(http.MethodPost, path, token, key, body(params))
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		if path == endpoint {
			return fixture.requests["kling-v3-video"]["params"]
		}
		return fixture.quoted["params"]
	}
	require.Empty(t, sent(endpoint, "imagesalice", "source-original", `{}`))
	var source model.Task
	require.NoError(t, model.DB.Where("user_id = ?", 7).First(&source).Error)
	require.Equal(t, "act_1", source.GetUpstreamTaskID())
	params := `{"source_task_id":"` + source.TaskID + `","fps":24}`
	want := map[string]any{"source_task_id": "act_1", "fps": 24.0}
	assert.Equal(t, want, sent("/v1/media/quotes", "imagesalice", "", params))
	assert.Equal(t, want, sent(endpoint, "imagesalice", "source-enhance", params), "the signed quote covers params, so both carry the same ID")
	replay := fixture.mediaCall(http.MethodPost, endpoint, "imagesalice", "source-enhance", body(params))
	assert.Contains(t, replay.Body.String(), `"replayed":true`)
	assert.Equal(t, 2, fixture.submissions)
	require.NoError(t, model.DB.Model(&source).Update("user_id", 8).Error)
	for _, path := range []string{"/v1/media/quotes", endpoint} {
		assert.Equal(t, map[string]any{"source_task_id": source.TaskID, "fps": 24.0}, sent(path, "imagesalice", "source-foreign", params),
			"another user's task is never resolved")
	}
}

func TestPlatformMediaFirstReadWithoutBackgroundPoll(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const endpoint = "/v1/media/generations"
	for i, tc := range []struct{ model, modality, path, want string }{
		{"kling-v3-video", "video", "/v1/tasks/%s", `"status":"SUCCESS"`},
		{"audio-fixture", "audio", "/v1/tasks/%s/artifacts", `"type":"audio"`},
		{"gpt-image-2", "image", "/v1/tasks/%s/artifacts/result/content", "PNG"},
		{"kling-v3-video", "video", endpoint + "/%s", `"status":"completed"`},
		{"audio-fixture", "audio", endpoint, `"status":"completed"`},
	} {
		fixture.modality = tc.modality
		body := fmt.Sprintf(`{"model":%q,"prompt":"test","authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`, tc.model)
		call := func(method, path string) *httptest.ResponseRecorder {
			req := httptest.NewRequest(method, path, nil)
			if method == http.MethodPost {
				req = httptest.NewRequest(method, path, strings.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Idempotency-Key", fmt.Sprintf("watch-fixture-%d", i))
			}
			req.Header.Set("Authorization", "Bearer imagesalice")
			res := httptest.NewRecorder()
			fixture.engine.ServeHTTP(res, req)
			require.Equal(t, http.StatusOK, res.Code, res.Body.String())
			return res
		}
		var task struct {
			ID string `json:"id"`
		}
		require.NoError(t, common.Unmarshal(call(http.MethodPost, endpoint).Body.Bytes(), &task))
		require.NotEmpty(t, task.ID)
		var response *httptest.ResponseRecorder
		if tc.path == endpoint {
			response = call(http.MethodPost, endpoint)
		} else {
			response = call(http.MethodGet, fmt.Sprintf(tc.path, task.ID))
		}
		assert.Contains(t, response.Body.String(), tc.want)
		assert.Equal(t, i+1, fixture.statusReads)
		assert.Equal(t, i+1, fixture.submissions)
	}
}

func TestPlatformImagesCompatibilityCountsOnePublicRequestForRateLimits(t *testing.T) {
	fixture := newPlatformImageTest(t)
	previousEnabled, previousCount, previousSuccess := setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount
	previousGroups := setting.ModelRequestRateLimitGroup
	setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount = true, 1, 1
	setting.ModelRequestRateLimitGroup = map[string][2]int{}
	t.Cleanup(func() {
		setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount = previousEnabled, previousCount, previousSuccess
		setting.ModelRequestRateLimitGroup = previousGroups
	})
	input := `{"model":"gpt-image-2","prompt":"one public request"}`
	status, _, body := fixture.generate(t, input, "fixture-rate-limited", "imagesalice")
	require.Equal(t, http.StatusOK, status, string(body))
	status, _, body = fixture.generate(t, input, "fixture-next-request", "imagesalice")
	assert.Equal(t, http.StatusTooManyRequests, status, string(body))
	assert.Equal(t, 1, fixture.submissions)
}

func TestPlatformImagesCompatibilityResumesAfterInterruptedWait(t *testing.T) {
	fixture := newPlatformImageTest(t)
	input := `{"model":"gpt-image-2","prompt":"resume this image"}`
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	fixture.cancelRead = cancel
	request := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(input)).WithContext(ctx)
	request.Header.Set("Authorization", "Bearer imagesalice")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Idempotency-Key", "fixture-resume-image")
	response := httptest.NewRecorder()
	fixture.engine.ServeHTTP(response, request)
	require.Equal(t, http.StatusGatewayTimeout, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "image_generation_pending")
	taskID := response.Header().Get("X-Task-Id")
	require.NotEmpty(t, taskID)
	assert.Equal(t, 1, fixture.submissions)
	fixture.cancelRead = nil
	status, headers, body := fixture.generate(t, input, "fixture-resume-image", "imagesalice")
	require.Equal(t, http.StatusOK, status, string(body))
	assert.Equal(t, "true", headers.Get("Idempotent-Replayed"))
	assert.Equal(t, taskID, headers.Get("X-Task-Id"))
	assert.Equal(t, 1, fixture.submissions)
	assert.Equal(t, 1, fixture.quotes)
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 5_000_000, user.Quota)
	assert.Equal(t, 60_000, user.UsedQuota)
}

// The OpenAI-style video endpoint parses a fixed task schema that has no quote
// fields, so a platform model must be sent to the native quote/create pair
// instead of failing later with a misleading "confirmed quote required".
func TestPlatformMediaVideoGenerationsPointsToNativeMediaAPI(t *testing.T) {
	fixture := newPlatformImageTest(t)
	input := `{"model":"kling-v3-video","prompt":"A red square","authorization_max":0.4,` +
		`"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`
	request := httptest.NewRequest(http.MethodPost, "/v1/video/generations", strings.NewReader(input))
	request.Header.Set("Authorization", "Bearer imagesalice")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Idempotency-Key", "fixture-video-order")
	response := httptest.NewRecorder()
	fixture.engine.ServeHTTP(response, request)
	require.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "platform_media_endpoint_required")
	assert.Contains(t, response.Body.String(), "POST /v1/media/quotes")
	assert.Contains(t, response.Body.String(), "POST /v1/media/generations")
	assert.Equal(t, 0, fixture.quotes)
	assert.Equal(t, 0, fixture.submissions)
	var tasks int64
	require.NoError(t, model.DB.Model(&model.Task{}).Count(&tasks).Error)
	assert.Zero(t, tasks)
	var user model.User
	require.NoError(t, model.DB.First(&user, 7).Error)
	assert.Equal(t, 5_000_000, user.Quota)
	assert.Zero(t, user.UsedQuota)
}

func TestPortalMediaReceiptRecovery(t *testing.T) {
	fixture := newPlatformImageTest(t)
	const endpoint = "/v1/media/generations"
	const prefix = "/api/open-platform"
	const origin = "https://brand.example"
	const body = `{"model":"gpt-image-2","prompt":"fixture","authorization_max":0.4,"authorization_token":"signed-fixture-quote","confirmed_price_book_id":"fixture-book"}`
	call := func(method, path, key string, mounted bool) (int, map[string]any) {
		var input io.Reader
		if method == http.MethodPost {
			input = strings.NewReader(body)
		}
		req := httptest.NewRequest(method, path, input)
		req.Header.Set("Authorization", "Bearer imagesalice")
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		if mounted {
			data, err := common.Marshal(common.PlatformPortal{Origin: origin, BasePath: "/api", TransportPath: prefix})
			require.NoError(t, err)
			encoded := base64.RawURLEncoding.EncodeToString(data)
			mac := hmac.New(sha256.New, []byte(os.Getenv("PLATFORM_RELAY_SECRET")))
			mac.Write([]byte(encoded))
			req.Header.Set("X-Platform-Portal-Context", encoded)
			req.Header.Set("X-Platform-Portal-Signature", hex.EncodeToString(mac.Sum(nil)))
		}
		res := httptest.NewRecorder()
		fixture.engine.ServeHTTP(res, req)
		var result map[string]any
		require.NoError(t, common.Unmarshal(res.Body.Bytes(), &result))
		return res.Code, result
	}
	for _, code := range []string{"quote_expired", "quote_mismatch"} {
		fixture.rejectQuote = code
		status, rejected := call("POST", endpoint, "audit-"+code, false)
		require.Equal(t, 409, status)
		err := rejected["error"].(map[string]any)
		assert.Equal(t, code, err["code"])
		assert.NotContains(t, err["message"], "{")
	}
	fixture.rejectQuote = ""
	const order = "portal-receipt-order"
	status, task := call("POST", endpoint, order, true)
	require.Equal(t, 200, status)
	id := task["id"].(string)
	fixture.awaitingReview = true
	status, pending := call("GET", endpoint+"/"+id, "", true)
	require.Equal(t, 200, status, pending)
	assert.Equal(t, "unknown", pending["status"])
	assert.Equal(t, 30.0, pending["poll_after_seconds"])
	assert.Nil(t, pending["billing"].(map[string]any)["charged"])
	_, replay := call("POST", endpoint, order, true)
	assert.Equal(t, "unknown", replay["status"])
	assert.Equal(t, prefix+endpoint+"/"+id, replay["task_url"])
	fixture.awaitingReview = false
	var done map[string]any
	// No background sweep runs. A fresh result must become visible on the next client poll.
	require.Eventually(t, func() bool {
		_, done = call("GET", endpoint+"/"+id, "", true)
		return done["status"] == "completed"
	}, 3*time.Second, 200*time.Millisecond)
	assert.Equal(t, "completed", done["status"])
	assert.Equal(t, 0.12, done["billing"].(map[string]any)["charged"])
	artifactsPath := "/v1/tasks/" + id + "/artifacts"
	assert.Equal(t, prefix+artifactsPath, done["result"].(map[string]any)["artifacts_url"])
	_, root := call("GET", endpoint+"/"+id, "", false)
	assert.Equal(t, artifactsPath, root["result"].(map[string]any)["artifacts_url"])
	_, list := call("GET", artifactsPath, "", true)
	download, err := url.Parse(list["artifacts"].([]any)[0].(map[string]any)["content_url"].(string))
	require.NoError(t, err)
	assert.Equal(t, "brand.example", download.Host)
	assert.Equal(t, prefix+artifactsPath+"/result/content", download.Path)
	contentRequest := httptest.NewRequest(http.MethodGet, strings.TrimPrefix(download.RequestURI(), prefix), nil)
	content := httptest.NewRecorder()
	fixture.engine.ServeHTTP(content, contentRequest)
	require.Equal(t, http.StatusOK, content.Code)
	assert.Equal(t, fixture.png, content.Body.Bytes())
	_, repeated := call("POST", endpoint, order, true)
	assert.Equal(t, "completed", repeated["status"])
	require.Equal(t, 1, fixture.submissions)
}
