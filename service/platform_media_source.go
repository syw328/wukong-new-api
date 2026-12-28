// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package service

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// PlatformMediaSourceBody replaces the public task ID in params.source_task_id
// with the platform's own ID. This gateway issues the public IDs, so the
// platform cannot resolve them. Quotes and submissions must agree, because the
// signed quote covers params. The platform judges any ID this user does not own.
func PlatformMediaSourceBody(userID int, body []byte, payload map[string]any) ([]byte, error) {
	params, _ := payload["params"].(map[string]any)
	taskID, _ := params["source_task_id"].(string)
	task, exists, err := model.GetByTaskId(userID, strings.TrimSpace(taskID))
	if err != nil || !exists || task.Platform != "platform-media" {
		return body, err
	}
	params["source_task_id"] = task.GetUpstreamTaskID()
	return common.Marshal(payload)
}
