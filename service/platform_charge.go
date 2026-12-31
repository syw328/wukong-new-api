package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"

	"github.com/bytedance/gopkg/util/gopool"
)

// The local price list is the visitor's: a customer of an agent, or a call that ended on another route, is charged
// differently by the platform. Let the asynchronous receipt land before reading. Keep the second and later deadlines unchanged.
var platformChargeDelays = []time.Duration{time.Second, 300 * time.Millisecond, 4 * time.Second, 15 * time.Second, time.Minute}

type platformChargeRequest struct {
	url      string
	headers  map[string]string
	tokenKey string
}

// reconcilePlatformCharge follows a logged call to its platform receipt without holding the caller's response.
// Without a receipt (unknown outcome, platform unreachable) the row keeps its estimate.
func reconcilePlatformCharge(relayInfo *relaycommon.RelayInfo, log *model.Log, other *model.LogOther) {
	if relayInfo == nil || log == nil || relayInfo.PlatformCallID == "" || relayInfo.ChannelMeta == nil ||
		relayInfo.BillingSource == BillingSourceSubscription {
		return
	}
	headers, err := PlatformRelayIdentityHeaders(relayInfo.UserId)
	if err != nil {
		return
	}
	headers["Authorization"] = "Bearer " + relayInfo.ApiKey
	request := platformChargeRequest{
		url:     strings.TrimRight(relayInfo.ChannelBaseUrl, "/") + "/v1/usage/" + url.PathEscape(relayInfo.PlatformCallID),
		headers: headers,
	}
	if !relayInfo.IsPlayground {
		request.tokenKey = relayInfo.TokenKey
	}
	callID := relayInfo.PlatformCallID
	gopool.Go(func() {
		for _, delay := range platformChargeDelays {
			time.Sleep(delay)
			cost, final, err := readPlatformCharge(request)
			if err != nil || !final {
				continue
			}
			if err := applyPlatformCharge(log, other, request.tokenKey, cost); err != nil {
				common.SysError(fmt.Sprintf("platform charge of %s was not applied to log %d: %s", callID, log.Id, err.Error()))
			}
			return
		}
		logger.LogWarn(context.Background(), fmt.Sprintf("[PlatformCharge] no final receipt for %s, log %d keeps its estimate", callID, log.Id))
	})
}

func readPlatformCharge(charge platformChargeRequest) (cost float64, final bool, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), platformQuotaClient.Timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, charge.url, nil)
	if err != nil {
		return 0, false, err
	}
	request.Header.Set("Accept", "application/json")
	for name, value := range charge.headers {
		request.Header.Set(name, value)
	}
	response, err := platformQuotaClient.Do(request)
	if err != nil {
		return 0, false, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 64<<10))
	if err != nil {
		return 0, false, err
	}
	var receipt struct {
		Final bool     `json:"is_final"`
		Cost  *float64 `json:"cost"`
	}
	if response.StatusCode != http.StatusOK {
		return 0, false, fmt.Errorf("HTTP %d", response.StatusCode)
	}
	if err := common.Unmarshal(body, &receipt); err != nil {
		return 0, false, err
	}
	if !receipt.Final || receipt.Cost == nil || *receipt.Cost < 0 {
		return 0, false, nil
	}
	return *receipt.Cost, true, nil
}

func applyPlatformCharge(log *model.Log, other *model.LogOther, tokenKey string, cost float64) error {
	actual, clamp := common.QuotaRoundChecked(cost * common.QuotaPerUnit)
	if clamp != nil {
		return fmt.Errorf("charge %g is out of range", cost)
	}
	// list_quota marks a row whose cost is not list price times tokens, so the log page does not present it as such.
	if difference := actual - log.Quota; difference > 1 || difference < -1 {
		other.SetPublic("list_quota", log.Quota)
	}
	return model.ApplyPlatformCharge(log, other, tokenKey, actual)
}
