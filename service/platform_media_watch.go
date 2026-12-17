// Copyright (C) 2026 QuantumNous and contributors. AGPL-3.0-or-later.
package service

import (
	"context"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/model"
)

type platformMediaWatchKey struct{}

// PlatformMediaWatched distinguishes an authenticated viewer from a background sweep.
func PlatformMediaWatched(ctx context.Context) bool {
	return ctx.Value(platformMediaWatchKey{}) == true
}

var (
	mediaReads     sync.Map // mediaReadKey -> completion signal, never a user's result or credentials
	mediaReadSlots = make(chan struct{}, 16)
)

type mediaRead struct {
	done    chan struct{}
	changed bool // published by closing done
}

type mediaReadKey struct {
	id                   int64
	owner                int
	publicID, upstreamID string
}

func mediaKey(t *model.Task) mediaReadKey {
	return mediaReadKey{t.ID, t.UserId, t.TaskID, t.PrivateData.UpstreamTaskID}
}

// RefreshPlatformMediaTask is for one already authorized task. Only the platform's
// saved state is queried here. The reconciler owns provider traffic and pacing.
func RefreshPlatformMediaTask(ctx context.Context, task *model.Task) *model.Task {
	if task == nil || task.Platform != "platform-media" || task.ID <= 0 || task.UserId <= 0 ||
		task.TaskID == "" || task.PrivateData.UpstreamTaskID == "" || GetTaskAdaptorFunc == nil ||
		(!isNonTerminalPollStatus(task.Status) && task.Status != model.TaskStatusUnknown) || ctx.Err() != nil {
		return task
	}

	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	key := mediaKey(task)
	read := &mediaRead{done: make(chan struct{})}
	if running, loaded := mediaReads.LoadOrStore(key, read); loaded {
		read = running.(*mediaRead)
		select {
		case <-read.done:
		case <-ctx.Done():
			return task
		}
	} else {
		defer close(read.done)
		select {
		case mediaReadSlots <- struct{}{}:
			defer func() { <-mediaReadSlots }()
		default:
			mediaReads.Delete(key)
			return task
		}
		// Throttle repeated reads even when the platform is unavailable. No
		// task data is retained during this short cooldown.
		defer func() {
			time.AfterFunc(time.Second, func() { mediaReads.CompareAndDelete(key, read) })
		}()
		channel, err := model.CacheGetChannel(task.ChannelId)
		if err != nil || channel == nil {
			return task
		}
		adaptor := newPollingAdaptor(task.Platform, channel)
		if adaptor == nil {
			return task
		}
		working := *task
		watch := context.WithValue(ctx, platformMediaWatchKey{}, true)
		if err := pollSingleTask(watch, adaptor, channel, &working); err != nil {
			return task
		}
		read.changed = !task.Snapshot().Equal(working.Snapshot())
	}
	if !read.changed {
		return task
	}
	// The conditional update may have lost to a different instance. Only
	// expose the durable result, never the adaptor's tentative state.
	stored, exists, err := model.GetTaskForProtocolObservation(ctx, task.UserId, task.Platform, task.TaskID)
	if err == nil && exists && mediaKey(stored) == key {
		return stored
	}
	return task
}
