// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// The AI management key is the owner's management key issued a second time
// for their own AI: same /v1/keys powers, valid until revoked, and revoked on
// its own. Only a dashboard login can issue or revoke it.

func GetAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	key, err := model.AIManagementKeys.Get(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, managementKeyStatusOf(model.AIManagementKeys, key))
}

func RotateAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	previous, err := model.AIManagementKeys.Get(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	full, key, err := model.AIManagementKeys.Rotate(c.GetInt("id"))
	if err != nil {
		common.ApiErrorI18n(c, i18n.MsgTokenGenerateFailed)
		common.SysError("failed to rotate AI management key: " + err.Error())
		return
	}
	tokenAuditParams(c)["rotated"] = previous != nil
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	c.Header("Cache-Control", "private, no-store")
	common.ApiSuccess(c, gin.H{"key": full, "status": managementKeyStatusOf(model.AIManagementKeys, key)})
}

func RevokeAIManagementKey(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	deleted, err := model.AIManagementKeys.Delete(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	tokenAuditParams(c)["changed"] = deleted
	common.SetContextKey(c, constant.ContextKeyTokenAuditSucceeded, true)
	common.ApiSuccess(c, managementKeyStatus{})
}

// AIManagementGuide answers GET /v1/keys/ai-guide: the manual the owner's AI
// reads before acting. It carries no secret and no account data.
func AIManagementGuide(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, "text/markdown; charset=utf-8", []byte(aiManagementGuide))
}

const aiManagementGuide = "# Managing this account's API keys\n\n" +
	"The account owner gave you a management key (`sk-ai-…`). With it you manage the owner's API keys on this site: " +
	"create keys, set each key's routing strategy and allowed channels, limit models, quota, IPs and expiry, " +
	"enable, disable and delete keys. It cannot call models, see the balance, top up or read usage.\n\n" +
	"## Rules\n\n" +
	"- `BASE` is the origin you fetched this guide from plus `/v1` (for example `https://example.com/v1`). Never send the management key to any other host, and do not follow redirects to another host.\n" +
	"- Send `Authorization: Bearer <management key>` and `Content-Type: application/json`. Keep the management key secret: do not print it in full, commit it, or put it in a client as a model key. If the user wants you to keep using it later, keep it in their secret store or an untracked environment variable.\n" +
	"- Do what the owner asks; confirm first before deleting a key, disabling a key that is in use, or changing many keys at once. Afterwards report briefly what changed (key name, setting, old → new).\n" +
	"- Key values are shown in full only once, in the `201` response of `POST /keys`. Put a new key straight into the target client's config or secret store; never paste it in chat. If a create request times out, list the keys before retrying so you do not create duplicates.\n" +
	"- `401 invalid_management_key` means the owner revoked access: stop and tell them. For other errors read `error.code`, `error.message` and `error.param`, fix the request and retry once.\n\n" +
	"## Endpoints\n\n" +
	"| Method | Path | Does |\n| --- | --- | --- |\n" +
	"| GET | `/keys?p=1&page_size=100` | List keys (masked), newest first. Returns `data`, `total`, `has_more`. |\n" +
	"| GET | `/keys/{id}` | One key. |\n" +
	"| POST | `/keys` | Create. `name` is required; any field below may be set. Returns `201` with the full `key` once. |\n" +
	"| POST | `/keys/{id}` | Update. Send only the fields to change. |\n" +
	"| DELETE | `/keys/{id}` | Delete. |\n" +
	"| GET | `/keys/available-routes` | Models this account can use and the routing strategies. |\n" +
	"| GET | `/keys/available-routes?model=ID` | Also that model's channels (`routes`): `id`, `provider`, `sku`, `available`, `startingPrice` (credits), measured `speed` and success statistics. |\n\n" +
	"## Key fields\n\n" +
	"| Field | Value |\n| --- | --- |\n" +
	"| `name` | Up to 50 bytes. Use a clear target name such as `cursor-laptop`. |\n" +
	"| `status` | `enabled` or `disabled`. |\n" +
	"| `routing_policy` | How requests choose a channel; see below. `null` removes it. New keys default to `most_reliable`. |\n" +
	"| `model_limits` | Allowed model IDs. In automatic mode, `null` or `[]` allows every model. |\n" +
	"| `quota` | `{\"unlimited\": true}` or `{\"unlimited\": false, \"limit\": 100}` in credits; `limit` includes what was already used. New keys are unlimited and spend from the account balance. |\n" +
	"| `allow_ips` | IPs or CIDRs; `null` clears the whitelist. |\n" +
	"| `expires_at` | RFC 3339 time or Unix seconds in the future; `null` never expires. |\n" +
	"| `allow_api_edit` | Lets the key change its own name, routing and status through `POST /key`. |\n\n" +
	"## Routing\n\n" +
	"Strategies: `most_reliable` (highest measured success rate), `cheapest` (lowest price for the request's exact parameters), " +
	"`fastest` (lowest measured latency), `balanced` (weighs all three). Fallback after a failure stays on the same strategy.\n\n" +
	"Same strategy for every model:\n\n" +
	"```json\n{\"routing_policy\": {\"version\": 2, \"mode\": \"automatic\", \"default_strategy\": \"cheapest\", \"allowed_strategies\": [\"cheapest\"], \"allow_fixed_routes\": true, \"model_rules\": []}}\n```\n\n" +
	"Custom mode allows only the models and channels listed in `model_rules`. Choose at least one model.\n\n" +
	"```json\n{\"routing_policy\": {\"version\": 2, \"mode\": \"custom\", \"default_strategy\": \"most_reliable\", \"allowed_strategies\": [\"most_reliable\"], \"allow_fixed_routes\": true,\n" +
	"  \"model_rules\": [{\"model\": \"gpt-image-2\", \"route_ids\": [\"<id>\", \"<id>\"], \"route_order\": \"manual\", \"default_strategy\": \"cheapest\", \"allowed_strategies\": [\"cheapest\"]}]}}\n```\n\n" +
	"- Take `route_ids` (1–32) from `GET /keys/available-routes?model=ID`; prefer routes with `available: true`. To pick \"the cheapest channels\" compare `startingPrice`; for \"the most stable\" compare the success statistics.\n" +
	"- `route_order`: `manual` tries the routes in the listed order; `strategy` orders them by the rule's strategy.\n" +
	"- Always set `allowed_strategies` to `[default_strategy]`.\n" +
	"- Custom mode sets `model_limits` from the rules. To add a model to an already restricted key, include the updated `model_limits` in the same request.\n" +
	"- `allow_fixed_routes: true` (the default for new keys) lets a request pin one channel with `route_id`; a pinned request never switches channel, and in custom mode only the listed channels can be pinned. Keep an existing key's value unless the owner asks.\n" +
	"- Changing routing invalidates unsubmitted price quotes for that key; tasks already accepted are not affected.\n\n" +
	"## Examples\n\n" +
	"```bash\n" +
	"curl -s \"$BASE/keys?p=1&page_size=100\" -H \"Authorization: Bearer $MGMT\"\n" +
	"curl -s \"$BASE/keys\" -H \"Authorization: Bearer $MGMT\" -H 'Content-Type: application/json' -d '{\"name\":\"cursor-laptop\",\"model_limits\":[\"gpt-image-2\"]}'\n" +
	"curl -s \"$BASE/keys/42\" -H \"Authorization: Bearer $MGMT\" -H 'Content-Type: application/json' -d '{\"status\":\"disabled\"}'\n" +
	"```\n\n" +
	"## Setting up a client with a key\n\n" +
	"Reuse a working key for the same client if one exists; otherwise create one named after the client. Configure the client with " +
	"base URL `BASE`, the new `sk-` key and a model it allows, using the client's own secret store and keeping its other providers. " +
	"Verify for free with `GET $BASE/key` using the new key as Bearer (shows its status, models and quota); do not make a paid call to test. " +
	"How to call models (chat, images, video, audio) is in `GET $BASE/skills/SKILL.md`.\n"
