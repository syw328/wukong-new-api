// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package model

import (
	"errors"
	"reflect"

	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

const AIManagementPrefix = "sk-ai-"

var (
	ErrAIApproval = errors.New("owner approval required")
	ErrAIConflict = errors.New("key changed during operation")
)

// Allocated is cumulative issuance authority in internal quota units, not wallet spend.
// Rotation replaces the credential, never the account's allocation history.
type AIKeyGrant struct {
	UserId     int    `gorm:"primaryKey;autoIncrement:false"`
	KeyHash    string `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	KeyTail    string `gorm:"type:varchar(4)"`
	ModelIDs   string `gorm:"type:text"`
	Budget     int    `gorm:"type:bigint"`
	Allocated  int    `gorm:"type:bigint"`
	CreatedAt  int64  `gorm:"autoCreateTime:false"`
	ExpiresAt  int64
	LastUsedAt int64
}

func (g *AIKeyGrant) Models() []string {
	if g.ModelIDs == "" {
		return []string{}
	}
	return strings.Split(g.ModelIDs, ",")
}

func GetAIKeyGrant(userID int) (*AIKeyGrant, error) {
	var grant AIKeyGrant
	err := DB.Where("user_id = ?", userID).First(&grant).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return &AIKeyGrant{UserId: userID}, nil
	}
	return &grant, err
}

func RotateAIKeyGrant(userID, budget int, ids string, hours int) (string, *AIKeyGrant, error) {
	random, err := common.GenerateRandomCharsKey(48)
	if err != nil {
		return "", nil, err
	}
	full := AIManagementPrefix + random
	var g AIKeyGrant
	err = DB.Transaction(func(tx *gorm.DB) error {
		err := lockForUpdate(tx).Where("user_id = ?", userID).First(&g).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if budget < g.Allocated || budget <= 0 || ids == "" {
			return ErrAIApproval
		}
		now := common.GetTimestamp()
		g = AIKeyGrant{
			UserId: userID, KeyHash: AccessTokenFingerprint(full), KeyTail: random[len(random)-4:],
			Budget: budget, Allocated: g.Allocated, ModelIDs: ids, CreatedAt: now, ExpiresAt: now + int64(hours)*3600,
		}
		if err != nil {
			return tx.Create(&g).Error
		}
		return tx.Model(&g).Select("*").Updates(&g).Error
	})
	if err != nil {
		return "", nil, err
	}
	return full, &g, nil
}

func RevokeAIKeyGrant(userID int) error {
	return DB.Model(&AIKeyGrant{}).Where("user_id = ?", userID).Update("expires_at", 0).Error
}

func ValidateAIManagementKey(full string) (*AIKeyGrant, error) {
	if len(full) != len(AIManagementPrefix)+48 || !strings.HasPrefix(full, AIManagementPrefix) {
		return nil, ErrManagementKeyInvalid
	}
	var g AIKeyGrant
	now := common.GetTimestamp()
	err := DB.Where("key_hash = ? AND expires_at > ?", AccessTokenFingerprint(full), now).First(&g).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrManagementKeyInvalid
	}
	if err != nil {
		return nil, err
	}
	if now-g.LastUsedAt >= 60 {
		if err := DB.Model(&g).Where("key_hash = ?", g.KeyHash).Update("last_used_at", now).Error; err != nil {
			return nil, err
		}
	}
	return &g, nil
}

func (g *AIKeyGrant) Allows(token *Token) bool {
	return g.checkScope()(token)
}

// A renewed grant can cover fewer models. Filter before pagination so that
// out-of-scope keys neither count toward the total nor leave empty pages.
func (g *AIKeyGrant) ListTokens(offset, size int) ([]*Token, int64, error) {
	rows, err := DB.Model(&Token{}).Where("user_id = ? AND ai_managed = ?", g.UserId, true).Order("id desc").Rows()
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	allowed := g.checkScope()
	var tokens []*Token
	var total int64
	for rows.Next() {
		var token Token
		if err := DB.ScanRows(rows, &token); err != nil {
			return nil, 0, err
		}
		if !allowed(&token) {
			continue
		}
		if total >= int64(offset) && len(tokens) < size {
			tokens = append(tokens, &token)
		}
		total++
	}
	return tokens, total, rows.Err()
}

func (g *AIKeyGrant) checkScope() func(*Token) bool {
	allowed := make(map[string]bool)
	for _, id := range g.Models() {
		allowed[id] = true
	}
	return func(token *Token) bool {
		if token.UserId != g.UserId || token.UnlimitedQuota || token.AllowApiEdit || !token.ModelLimitsEnabled || token.ModelLimits == "" {
			return false
		}

		for _, id := range token.GetModelLimits() {
			if !allowed[id] {
				return false
			}
		}
		policy, err := token.GetRoutingPolicy()
		return err == nil && policy != nil && !policy.AllowFixedRoutes
	}
}

// Lock the grant first, then the child. Validate remote routes before taking
// locks and reject stale edits instead of writing back a pre-charge balance.
func (g *AIKeyGrant) WriteToken(previous, next *Token) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var grant AIKeyGrant
		err := lockForUpdate(tx).Where("user_id = ? AND key_hash = ?", g.UserId, g.KeyHash).First(&grant).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrManagementKeyInvalid
		}
		if err != nil {
			return err
		}
		if grant.ExpiresAt <= common.GetTimestamp() {
			return ErrManagementKeyInvalid
		}
		oldLimit := 0
		if previous != nil {
			var current Token
			if err := lockForUpdate(tx).Where("id = ? AND user_id = ? AND ai_managed = ?", previous.Id, grant.UserId, true).First(&current).Error; err != nil {
				return err
			}
			if !reflect.DeepEqual(current, *previous) {
				return ErrAIConflict
			}
			if !grant.Allows(&current) {
				return ErrAIApproval
			}
			if err := invalidateTokenCacheForMutation(current.Key); err != nil {
				return err
			}
			if next == nil {
				return tx.Delete(&current).Error
			}
			oldLimit = current.UsedQuota + current.RemainQuota
		} else {
			var count int64
			if err := tx.Model(&Token{}).Where("user_id = ?", grant.UserId).Count(&count).Error; err != nil {
				return err
			}
			if count >= int64(operation_setting.GetMaxUserTokens()) {
				return ErrAIConflict
			}
		}
		if !grant.Allows(next) {
			return ErrAIApproval
		}
		limit := next.RemainQuota + next.UsedQuota
		if limit <= 0 || oldLimit < 0 || limit > grant.Budget || limit-oldLimit > grant.Budget-grant.Allocated {
			return ErrAIApproval
		}
		if limit > oldLimit {
			if err := tx.Model(&grant).Update("allocated", grant.Allocated+(limit-oldLimit)).Error; err != nil {
				return err
			}
		}
		if previous == nil {
			next.AIManaged = true
			return tx.Create(next).Error
		}
		cols := []string{"name", "status", "expired_time", "model_limits", "allow_ips", "routing_policy"}
		if limit != oldLimit {
			cols = append(cols, "remain_quota")
		}
		return tx.Model(&Token{}).Where("id = ? AND user_id = ?", previous.Id, grant.UserId).Select(cols).Updates(next).Error
	})
}
