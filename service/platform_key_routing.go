// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package service

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const PlatformKeyContextHeader = "X-Platform-Key-Context"

// PlatformClientUserAgentHeader carries the caller's own User-Agent to the platform, which sees
// only this portal's Go client otherwise. Printable ASCII, at most 512 bytes; empty is omitted.
const PlatformClientUserAgentHeader = "X-Platform-Client-User-Agent"

func PlatformClientUserAgent(userAgent string) string {
	value := strings.Map(func(r rune) rune {
		if r < 0x20 || r > 0x7e {
			return -1
		}
		return r
	}, userAgent)
	return strings.TrimSpace(value[:min(len(value), 512)])
}

// The auth cache contains model limits but no route rules. Check the reason only on denial.
func ModelForbiddenMessage(c *gin.Context, name string) string {
	token, err := model.GetTokenByIds(c.GetInt("token_id"), c.GetInt("id"))
	if err == nil {
		_, err = token.PlatformRoutingContext(name)
	}
	return modelDenial(c, name, err)
}

func modelDenial(c *gin.Context, name string, err error) string {
	key := i18n.MsgDistributorTokenModelForbidden
	if errors.Is(err, model.ErrCustomModelNotSelected) {
		key = i18n.MsgCustomModelNotSelected
	}
	return i18n.T(c, key, map[string]any{"Model": strings.TrimPrefix(name, "platform-media:")})
}

// Read the current owned token row for each new quote/submission. In-flight
// work and result polling keep their frozen authorization; a stale token cache
// must never re-enable a model or strategy that its owner just removed.
func PlatformKeyRoutingHeader(userID, tokenID int, modelName string) (string, error) {
	if tokenID <= 0 || userID <= 0 {
		return "", fmt.Errorf("platform key identity is required")
	}
	token, err := model.GetTokenByIds(tokenID, userID)
	if err != nil || token == nil || token.Status != common.TokenStatusEnabled ||
		(token.ExpiredTime != -1 && token.ExpiredTime <= common.GetTimestamp()) {
		return "", fmt.Errorf("platform key is unavailable")
	}
	policy, err := token.PlatformRoutingContext(modelName)
	if errors.Is(err, model.ErrCustomModelNotSelected) {
		return "", errors.New(modelDenial(nil, modelName, err))
	}
	if err != nil {
		return "", err
	}
	encoded, err := common.Marshal(policy)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(encoded), nil
}

// Unsupported channel implementations must not silently ignore a saved policy.
func CheckKeyRoutingTarget(userID, tokenID int, platform bool) error {
	if platform || tokenID <= 0 {
		return nil
	}
	token, err := model.GetTokenByIds(tokenID, userID)
	if err != nil {
		return fmt.Errorf("key permissions are unavailable")
	}
	if token.RoutingPolicy != "" {
		return fmt.Errorf("this key requires platform routing; this channel does not support its policy")
	}
	return nil
}

// KeyMayPinRoute reports whether a request made with this key may name its own route.
func KeyMayPinRoute(userID, tokenID int) (bool, error) {
	token, err := model.GetTokenByIds(tokenID, userID)
	if err != nil {
		return false, err
	}
	policy, err := token.GetRoutingPolicy()
	if err != nil {
		return false, err
	}
	return policy == nil || policy.AllowFixedRoutes, nil
}

func PlatformKeyRoutingEnabled() bool {
	return strings.TrimSpace(os.Getenv("PLATFORM_RELAY_SECRET")) != ""
}
