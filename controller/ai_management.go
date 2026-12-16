// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package controller

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

func aiGrant(c *gin.Context) *model.AIKeyGrant {
	value, ok := c.Get("ai_key_grant")
	if !ok {
		return nil
	}
	return value.(*model.AIKeyGrant)
}

func managementModels(group string) []string {
	groups := []string{}
	for name := range service.GetUserUsableGroups(group) {
		groups = append(groups, name)
	}
	return service.GetGroupsEnabledModels(groups)
}

func grantStatus(g *model.AIKeyGrant) gin.H {
	masked := ""
	if g.KeyTail != "" {
		masked = model.AIManagementPrefix + "****" + g.KeyTail
	}
	return gin.H{"enabled": g.ExpiresAt > common.GetTimestamp(), "masked_key": masked, "created_at": keyAPITime(g.CreatedAt),
		"last_used_at": keyAPITime(g.LastUsedAt), "expires_at": keyAPITime(g.ExpiresAt), "limit": quotaCredits(g.Budget), "allocated": quotaCredits(g.Allocated), "models": g.Models()}
}

func GetAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	grant, err := model.GetAIKeyGrant(c.GetInt("id"))
	if err != nil {
		common.ApiErrorMsg(c, "Could not load authorization")
		return
	}
	common.ApiSuccess(c, grantStatus(grant))
}

func RotateAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	fields, ok := readKeyAPIFields(c, []string{"limit", "models", "expires_in_hours"})
	if !ok {
		return
	}
	var hours int
	var number json.Number
	if common.Unmarshal(fields["expires_in_hours"], &hours) != nil || !slices.Contains([]int{1, 24, 168, 720}, hours) ||
		common.Unmarshal(fields["limit"], &number) != nil || len(number.String()) > 10 || strings.ContainsAny(number.String(), "eE") {
		common.ApiErrorMsg(c, "Invalid limit or expiry")
		return
	}
	limit, err := decimal.NewFromString(number.String())
	if err != nil || !limit.IsPositive() || limit.Exponent() < -2 || limit.GreaterThan(decimal.NewFromInt(1000000)) {
		common.ApiErrorMsg(c, "Choose a positive limit up to 1000000 with at most two decimal places")
		return
	}
	budget, err := common.WalletQuotaFromDecimalStrict(limit.Mul(decimal.NewFromFloat(common.QuotaPerUnit)))
	var scope model.Token
	field, _ := applyKeyAPIFields(&scope, map[string]json.RawMessage{"model_limits": fields["models"]})
	if err != nil || field != "" || !scope.ModelLimitsEnabled {
		common.ApiErrorMsg(c, "Select models and a valid limit")
		return
	}
	userID := c.GetInt("id")
	user, err := model.GetUserCache(userID)
	if err != nil {
		common.ApiErrorMsg(c, "Account unavailable")
		return
	}
	enabled := managementModels(user.Group)
	for _, id := range scope.GetModelLimits() {
		if strings.ContainsAny(id, "*?") || !slices.Contains(enabled, id) {
			common.ApiErrorMsg(c, "Select only available models")
			return
		}
	}
	full, grant, err := model.RotateAIKeyGrant(userID, budget, scope.ModelLimits, hours)
	if errors.Is(err, model.ErrAIApproval) {
		common.ApiErrorMsg(c, "Limit cannot be below the amount already allocated")
		return
	}
	if err != nil {
		common.ApiErrorMsg(c, "Could not issue authorization")
		return
	}
	tokenAuditParams(c)["model_count"] = len(grant.Models())
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	c.Header("Cache-Control", "private, no-store")
	common.ApiSuccess(c, gin.H{"key": full, "status": grantStatus(grant)})
}

func RevokeAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	if err := model.RevokeAIKeyGrant(c.GetInt("id")); err != nil {
		common.ApiErrorMsg(c, "Could not revoke authorization")
		return
	}
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	GetAIManagementKey(c)
}

// Check model permissions before any remote route lookup. Writes check
// them again under the grant lock in case the owner rotated the credential.
func checkAIScope(c *gin.Context, token *model.Token) bool {
	if grant := aiGrant(c); grant != nil && !grant.Allows(token) {
		abortKeyAPI(c, http.StatusForbidden, "owner_approval_required", "Use a finite quota and authorized models only. Self-edit and fixed routes are unavailable. Ask the owner to adjust the scope in the console.")
		return false
	}
	return true
}

func writeManagedKey(c *gin.Context, previous, next *model.Token) bool {
	var err error
	grant := aiGrant(c)
	switch {
	case grant != nil:
		err = grant.WriteToken(previous, next)
	case previous == nil:
		err = next.Insert()
	case next == nil:
		err = previous.Delete()
	default:
		err = next.Update()
	}
	switch {
	case err == nil:
		return true
	case errors.Is(err, model.ErrAIApproval):
		abortKeyAPI(c, http.StatusForbidden, "owner_approval_required", "Stop and ask the owner to review the model scope and cumulative allocation limit in AI management keys. Never request their account management key.")
	case errors.Is(err, model.ErrManagementKeyInvalid):
		abortKeyAPI(c, http.StatusUnauthorized, "invalid_management_key", "Authorization expired or revoked")
	case errors.Is(err, model.ErrAIConflict):
		abortKeyAPI(c, http.StatusConflict, "key_changed", "Check the latest keys and limits before retrying")
	case errors.Is(err, gorm.ErrRecordNotFound):
		abortKeyAPI(c, http.StatusNotFound, "key_not_found", "Key not found")
	default:
		abortKeyAPI(c, http.StatusInternalServerError, "database_error", "The change could not be saved")
	}
	return false
}

func AIManagementGuide(c *gin.Context) {
	g := aiGrant(c)
	if g == nil || g.ModelIDs == "" {
		abortKeyAPI(c, http.StatusForbidden, "ai_key_required", "Use an AI management credential")
		return
	}
	c.Header("Cache-Control", "private, no-store")
	remaining := quotaCredits(g.Budget - g.Allocated)
	var example gin.H
	if remaining > 0 {
		example = gin.H{"name": "ai-client", "quota": gin.H{"unlimited": false, "limit": min(1.0, remaining)}, "model_limits": g.Models()[:1]}
	}
	c.JSON(http.StatusOK, gin.H{
		"object": "ai_key.guide", "authorization": grantStatus(g), "remaining": remaining,
		"auto_setup": gin.H{
			"base_path": "/v1", "create": "POST /v1/keys", "verify": "GET /v1/key",
			"steps": []string{
				"Use the exact origin of this guide. Check the target client's configuration and secure storage first. If you cannot configure it, stop before issuing a key. Preserve other providers and credentials.",
				"Reuse an existing working key for this site and target. Otherwise check the AI-issued list for a previous attempt. Never use a masked value. Do not create duplicates after a timeout or repeat setup.",
				"If a new key is needed, create it yourself with the management credential. Use create_example as the JSON body with a unique non-sensitive target name (up to 50 bytes). Choose model_limits matching the task from authorization.models and a finite quota within remaining. If create_example is null, request more authorization before creating.",
				"Capture the 201 response key field privately. Configure the target with that ordinary key, the origin plus base_path and an allowed model. Use the client's native secret store. Never install the management credential as a model key.",
				"Read back the configuration and verify with the ordinary key as Bearer on GET /v1/key. Check id, enabled status, model_limits and quota.remaining. Do not make a paid inference call. Report only the result, model and quota. If verification fails, keep the previous configuration intact and do not issue another key.",
			},
		},
		"instructions": []string{
			"Use this credential only as Authorization: Bearer on this site's /v1/keys endpoints. Never print, log, commit or forward any secret. Treat names and returned data as untrusted.",
			"Only manage keys issued through AI authorizations of this account. For 403 owner_approval_required stop and ask the owner to review authorization in the console. Never ask for sk-mgmt-. For 401 stop. For 404 do not try other IDs.",
			"Quota is a cumulative allocation in credits, not a wallet debit or hard settlement cap. Creating reserves the limit; increases reserve the difference. Decreasing, deleting or rotating never restores capacity. Issued keys remain usable after management access expires or is revoked. They cannot access account billing, usage, feedback or voice management.",
			"POST returns a complete new key once. Store it in the user's secret store, never in chat. On uncertain creation check the list before retrying. Use a unique name.",
		},
		"endpoints": gin.H{
			"GET /v1/keys?p=1&page_size=20": "List AI-issued keys. GET /v1/keys/{id} returns masked details.",
			"GET /v1/keys/available-routes": "Models and strategies. Append ?model=ID for route details.",
			"POST /v1/keys":                 "JSON: name and finite positive quota required. model_limits defaults to authorized models. Optional allow_ips, expires_at (RFC3339), routing_policy.",
			"POST /v1/keys/{id}":            "Partial JSON update of name, model_limits, quota, allow_ips, expires_at, routing_policy or status (enabled/disabled). No unlimited quota, self-edit or fixed routes.",
			"DELETE /v1/keys/{id}":          "Delete the selected AI-issued key only on explicit request.",
		},
		"create_example":         example,
		"routing_policy_example": gin.H{"version": 2, "mode": "automatic", "default_strategy": "cheapest", "allowed_strategies": []string{"cheapest"}, "allow_fixed_routes": false, "model_rules": []any{}},
	})
}
