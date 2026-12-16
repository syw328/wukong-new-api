package model

import (
	"github.com/QuantumNous/new-api/common"
)

// ApplyPlatformCharge replaces the estimate of a logged call with what the platform really charged, in the log row, the
// key's usage, the account and channel totals and the usage chart. The row itself is the guard: a second run finds the
// estimate gone and changes nothing. The wallet is not touched, it mirrors the platform balance on its own.
func ApplyPlatformCharge(log *Log, other *LogOther, tokenKey string, actualQuota int) error {
	if log == nil || log.Id <= 0 || actualQuota < 0 || common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return nil
	}
	result := LOG_DB.Model(&Log{}).Where("id = ? AND type = ? AND quota = ?", log.Id, LogTypeConsume, log.Quota).
		Updates(map[string]any{"quota": actualQuota, "other": other.JSONString()})
	delta := actualQuota - log.Quota
	if result.Error != nil || result.RowsAffected == 0 || delta == 0 {
		return result.Error
	}
	log.Quota = actualQuota
	UpdateUserUsedQuota(log.UserId, delta)
	UpdateChannelUsedQuota(log.ChannelId, delta)
	if common.DataExportEnabled {
		LogQuotaData(QuotaDataLogParams{UserID: log.UserId, Username: log.Username, ModelName: log.ModelName, Quota: delta,
			CreatedAt: log.CreatedAt, UseGroup: log.Group, TokenID: log.TokenId, ChannelID: log.ChannelId,
			NodeName: common.NodeName, Adjustment: true})
	}
	if log.TokenId <= 0 {
		return nil
	}
	if delta > 0 {
		return DecreaseTokenQuota(log.TokenId, tokenKey, delta)
	}
	return IncreaseTokenQuota(log.TokenId, tokenKey, -delta)
}
