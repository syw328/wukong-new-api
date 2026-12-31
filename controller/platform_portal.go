// Copyright (C) 2026 QuantumNous and contributors. Licensed under AGPL-3.0-or-later.
// Modified for tenant-scoped catalog, account prices, media quotes, platform JSON relays and the skills file.
package controller

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"golang.org/x/sync/singleflight"
)

var platformPortalClient = &http.Client{Timeout: 90 * time.Second,
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

// Only the site's public, anonymous catalog may share a read. Prices, quotes and
// credentials stay per request. No entry survives completion or a site change.
var catalogReads singleflight.Group

type platformJSONReply struct {
	header http.Header
	status int
	data   []byte
}

func readPublicCatalog(request *http.Request) <-chan singleflight.Result {
	return catalogReads.DoChan(request.URL.String(), func() (any, error) {
		// A canceled viewer must not cancel other viewers. The client timeout still bounds this read.
		response, err := platformPortalClient.Do(request.Clone(context.WithoutCancel(request.Context())))
		if err != nil {
			return nil, err
		}
		defer response.Body.Close()
		data, err := platformJSON(response)
		return platformJSONReply{response.Header, response.StatusCode, data}, err
	})
}

func proxyPlatformPortal(c *gin.Context, path string, accountPrice bool, mediaQuote bool) {
	origin, ok := common.PlatformPortalOrigin(c.Request)
	if !ok {
		c.JSON(503, gin.H{"success": false, "message": "Platform catalog is not configured"})
		return
	}
	var body []byte
	var err error
	if c.Request.Method == http.MethodPost {
		body, err = io.ReadAll(io.LimitReader(c.Request.Body, (1<<20)+1))
		if err != nil || len(body) > 1<<20 {
			c.JSON(413, gin.H{"success": false, "message": "Request is too large"})
			return
		}
		var payload map[string]any
		if common.Unmarshal(body, &payload) != nil {
			c.JSON(400, gin.H{"success": false, "message": "JSON object required"})
			return
		}
		if mediaQuote && c.GetBool("token_model_limit_enabled") {
			limits, valid := c.Get("token_model_limit")
			allowed, typed := limits.(map[string]bool)
			name, named := payload["model"].(string)
			if !valid || !typed || !named || !allowed[name] {
				c.JSON(403, gin.H{"success": false, "message": service.ModelForbiddenMessage(c, name)})
				return
			}
		}
		if mediaQuote {
			if body, err = service.PlatformMediaSourceBody(c.GetInt("id"), body, payload); err != nil {
				platformReadError(c, err)
				return
			}
		}
	}
	request, err := http.NewRequestWithContext(c.Request.Context(), c.Request.Method, origin+path, bytes.NewReader(body))
	if err != nil {
		c.JSON(503, gin.H{"success": false, "message": "Platform request is unavailable"})
		return
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	if path == "/api/developer/platform-catalog" && request.Method == http.MethodGet {
		if err := request.Context().Err(); err != nil {
			platformReadError(c, err)
			return
		}
		select {
		case <-request.Context().Done():
			platformReadError(c, request.Context().Err())
		case result := <-readPublicCatalog(request):
			if result.Err != nil {
				platformReadError(c, result.Err)
				return
			}
			writePlatformJSON(c, result.Val.(platformJSONReply))
		}
		return
	}
	request.Header.Set("Idempotency-Key", c.GetHeader("Idempotency-Key"))
	if (accountPrice && c.GetInt("id") > 0) || mediaQuote {
		headers, identityErr := service.PlatformRelayIdentityHeaders(c.GetInt("id"))
		if identityErr != nil {
			c.JSON(403, gin.H{"success": false, "message": "Sign in with your platform account to continue"})
			return
		}
		for name, value := range headers {
			request.Header.Set(name, value)
		}
	}
	if mediaQuote {
		var payload struct {
			Model string `json:"model"`
		}
		if common.Unmarshal(body, &payload) != nil {
			c.JSON(400, gin.H{"success": false, "message": "Invalid model"})
			return
		}
		policy, policyErr := service.PlatformKeyRoutingHeader(c.GetInt("id"), c.GetInt("token_id"), payload.Model)
		if policyErr != nil {
			c.JSON(403, gin.H{"success": false, "message": policyErr.Error()})
			return
		}
		request.Header.Set(service.PlatformKeyContextHeader, policy)
		key, err := platformPortalServiceKey()
		if err != nil {
			c.JSON(503, gin.H{"success": false, "message": "Platform gateway is not ready"})
			return
		}
		request.Header.Set("Authorization", "Bearer "+key)
	}
	readOnly := request.Method == http.MethodGet || mediaQuote || path == "/api/developer/model-prices"
	response, err := platformPortalClient.Do(request)
	if err != nil {
		if readOnly {
			platformReadError(c, err)
		} else {
			c.JSON(503, gin.H{"success": false, "message": "Platform request result is unknown; retry with the same Idempotency-Key or query the original order"})
		}
		return
	}
	defer response.Body.Close()
	if err := copyPlatformJSONResponse(c, response); err != nil {
		if readOnly {
			platformReadError(c, err)
		} else {
			c.JSON(503, gin.H{"success": false, "message": "Invalid platform response"})
		}
	}
}

func platformReadError(c *gin.Context, err error) {
	if errors.Is(c.Request.Context().Err(), context.Canceled) {
		c.Status(499)
		return
	}
	status, code, message := http.StatusBadGateway, "platform_unavailable", "Platform lookup failed"
	if errors.Is(err, context.DeadlineExceeded) {
		status, code, message = http.StatusGatewayTimeout, "gateway_timeout", "Platform lookup timed out"
	}
	c.JSON(status, gin.H{"success": false, "message": message, "error": gin.H{"type": code, "code": code, "message": message}})
}

// copyPlatformJSONResponse relays a bounded JSON object with the platform's
// status and rate-limit headers. A redirect or non-JSON body is refused so a
// misrouted origin can neither send the caller elsewhere nor leak a page.
func copyPlatformJSONResponse(c *gin.Context, response *http.Response) error {
	data, err := platformJSON(response)
	if err != nil {
		return err
	}
	writePlatformJSON(c, platformJSONReply{response.Header, response.StatusCode, data})
	return nil
}

func platformJSON(response *http.Response) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(response.Body, (8<<20)+1))
	if err != nil {
		return nil, err
	}
	var payload map[string]any
	if len(data) > 8<<20 || common.Unmarshal(data, &payload) != nil || response.StatusCode >= 300 && response.StatusCode < 400 {
		return nil, errors.New("invalid platform JSON response")
	}
	return data, nil
}

func writePlatformJSON(c *gin.Context, reply platformJSONReply) {
	for _, name := range []string{"X-Token-Count-Source", "Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"} {
		if value := reply.header.Get(name); value != "" {
			c.Header(name, value)
		}
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("Vary", "Cookie, Authorization, Host")
	c.Data(reply.status, "application/json; charset=utf-8", reply.data)
}

func GetPlatformCatalog(c *gin.Context) {
	proxyPlatformPortal(c, "/api/developer/platform-catalog", false, false)
}
func GetPlatformAccountUsage(c *gin.Context) {
	query := url.Values{}
	for _, key := range []string{"days", "before"} {
		if value := c.Query(key); value != "" {
			query.Set(key, value)
		}
	}
	proxyPlatformPortal(c, "/api/developer/relay-usage?"+query.Encode(), true, false)
}

func GetPlatformBalance(c *gin.Context) {
	if c.GetInt("id") <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "API key required"})
		return
	}
	proxyPlatformPortal(c, "/api/developer/relay-balance", true, false)
}
func PostPlatformModelPrices(c *gin.Context) {
	proxyPlatformPortal(c, "/api/developer/model-prices", true, false)
}
func PostPlatformMediaQuote(c *gin.Context) { proxyPlatformPortal(c, "/v1/media/quotes", false, true) }
func GetPlatformMediaTemplate(c *gin.Context) {
	source, err := plugins.Source("platform-media")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"source": source})
}

// Recharge identity comes from the authenticated key owner's platform binding.
func PostPlatformRecharge(c *gin.Context) {
	proxyPlatformPortal(c, "/api/developer/relay-recharge/orders", true, false)
}
func GetPlatformRecharge(c *gin.Context) {
	proxyPlatformPortal(c, "/api/developer/relay-recharge/orders/"+url.PathEscape(c.Param("order_id")), true, false)
}
func GetPlatformRechargeOptions(c *gin.Context) {
	proxyPlatformPortal(c, "/api/developer/relay-recharge/options", true, false)
}

// GetPlatformSkills relays GET /v1/skills and /v1/skills/SKILL.md, which need
// no key: no identity, cookie or key is sent, and only a JSON or Markdown body
// comes back.
func GetPlatformSkills(c *gin.Context) {
	origin, ok := common.PlatformPortalOrigin(c.Request)
	if !ok {
		abortPlatformRelay(c, http.StatusServiceUnavailable, "platform_unavailable", "Platform gateway is not configured")
		return
	}
	request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, origin+c.FullPath(), nil)
	if err != nil {
		abortPlatformRelay(c, http.StatusServiceUnavailable, "platform_unavailable", "Platform request is unavailable")
		return
	}
	response, err := platformPortalClient.Do(request)
	if err != nil {
		platformReadError(c, err)
		return
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, (2<<20)+1))
	contentType := response.Header.Get("Content-Type")
	mediaType, _, _ := mime.ParseMediaType(contentType)
	if err != nil || len(data) > 2<<20 || (response.StatusCode >= 300 && response.StatusCode < 400) ||
		(mediaType != "application/json" && mediaType != "text/markdown") {
		abortPlatformRelay(c, http.StatusBadGateway, "platform_response_invalid", "Invalid platform response")
		return
	}
	if cache := response.Header.Get("Cache-Control"); cache != "" {
		c.Header("Cache-Control", cache)
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(response.StatusCode, contentType, data)
}

func platformPortalServiceKey() (string, error) {
	gateway, err := model.GetChannelById(1, true)
	if err != nil || gateway == nil || gateway.Status != common.ChannelStatusEnabled {
		return "", errors.New("platform gateway is not ready")
	}
	key, _, keyErr := gateway.GetNextEnabledKey()
	if keyErr != nil || key == "" {
		return "", errors.New("platform gateway is not ready")
	}
	return key, nil
}
