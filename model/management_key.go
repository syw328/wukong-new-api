// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
// New file: the account's API management keys. They authenticate only the
// /v1/keys management endpoints; the tables hold no usable secret.
package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	ManagementKeyPrefix   = "sk-mgmt-"
	AIManagementKeyPrefix = "sk-ai-"
)

// ManagementKey stores the SHA-256 of the full key and its last four characters
// for display. One row per account; deleting the row revokes the key.
type ManagementKey struct {
	Id         int    `json:"-"`
	UserId     int    `json:"-" gorm:"uniqueIndex"`
	KeyHash    string `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	KeyTail    string `json:"-" gorm:"type:varchar(8)"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint"`
	LastUsedAt int64  `json:"last_used_at" gorm:"bigint"`
}

// AIManagementKey is the same credential issued for the owner's own AI. It has
// the same powers and lives until revoked, but in its own table so that
// revoking the AI's copy never breaks the owner's scripts.
type AIManagementKey struct{ ManagementKey }

func (AIManagementKey) TableName() string { return "ai_management_keys" }

type ManagementKeyStore struct {
	Prefix string
	table  string
}

var (
	AccountManagementKeys = ManagementKeyStore{Prefix: ManagementKeyPrefix, table: "management_keys"}
	AIManagementKeys      = ManagementKeyStore{Prefix: AIManagementKeyPrefix, table: AIManagementKey{}.TableName()}
)

var ErrManagementKeyInvalid = errors.New("invalid management key")

func (s ManagementKeyStore) Masked(key *ManagementKey) string {
	return s.Prefix + "****" + key.KeyTail
}

func (s ManagementKeyStore) Get(userID int) (*ManagementKey, error) {
	var key ManagementKey
	err := DB.Table(s.table).Where("user_id = ?", userID).Take(&key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &key, nil
}

// Rotate issues a new key for the account, replacing any previous one at
// once. The full value is returned to the caller and never stored.
func (s ManagementKeyStore) Rotate(userID int) (string, *ManagementKey, error) {
	random, err := common.GenerateRandomCharsKey(48)
	if err != nil {
		return "", nil, err
	}
	full := s.Prefix + random
	now := common.GetTimestamp()
	row := ManagementKey{UserId: userID, KeyHash: AccessTokenFingerprint(full), KeyTail: random[len(random)-4:], CreatedAt: now}
	err = DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Table(s.table).Where("user_id = ?", userID).
			Updates(map[string]any{"key_hash": row.KeyHash, "key_tail": row.KeyTail, "created_at": now, "last_used_at": 0})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected > 0 {
			return nil
		}
		return tx.Table(s.table).Create(&row).Error
	})
	if err != nil {
		return "", nil, err
	}
	return full, &row, nil
}

func (s ManagementKeyStore) Delete(userID int) (bool, error) {
	result := DB.Table(s.table).Where("user_id = ?", userID).Delete(&ManagementKey{})
	return result.RowsAffected > 0, result.Error
}

// Validate resolves a presented key of this kind to its row.
func (s ManagementKeyStore) Validate(presented string) (*ManagementKey, error) {
	if !strings.HasPrefix(presented, s.Prefix) || len(presented) > 128 {
		return nil, ErrManagementKeyInvalid
	}
	var key ManagementKey
	err := DB.Table(s.table).Where("key_hash = ?", AccessTokenFingerprint(presented)).Take(&key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrManagementKeyInvalid
	}
	if err != nil {
		return nil, err
	}
	return &key, nil
}

// Touch records use at most once a minute per key.
func (s ManagementKeyStore) Touch(key *ManagementKey) {
	now := common.GetTimestamp()
	if key == nil || now-key.LastUsedAt < 60 {
		return
	}
	if err := DB.Table(s.table).Where("id = ?", key.Id).Update("last_used_at", now).Error; err != nil {
		common.SysLog("failed to record management key use: " + err.Error())
	}
}
