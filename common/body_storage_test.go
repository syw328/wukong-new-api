package common

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDiskCacheReclaimsOnlyAbandonedRequests(t *testing.T) {
	if root := os.Getenv("NEWAPI_TEST_CACHE_CHILD_ROOT"); root != "" {
		SetDiskCacheConfig(DiskCacheConfig{Path: root})
		body, err := newDiskStorage([]byte("body"), root)
		require.NoError(t, err)
		_, err = WriteDiskCacheFileString(DiskCacheTypeFile, "file")
		require.NoError(t, err)
		fmt.Println(filepath.Dir(body.filePath))
		_, _ = io.Copy(io.Discard, os.Stdin)
		return
	}
	config := GetDiskCacheConfig()
	t.Cleanup(func() { SetDiskCacheConfig(config) })
	dir := t.TempDir()
	SetDiskCacheConfig(DiskCacheConfig{Path: dir})
	root := GetDiskCacheDir()
	child := exec.Command(os.Args[0], "-test.run=^TestDiskCacheReclaimsOnlyAbandonedRequests$")
	child.Env = append(os.Environ(), "NEWAPI_TEST_CACHE_CHILD_ROOT="+dir)
	in, err := child.StdinPipe()
	require.NoError(t, err)
	defer in.Close()
	out, err := child.StdoutPipe()
	require.NoError(t, err)
	require.NoError(t, child.Start())
	t.Cleanup(func() {
		if child.ProcessState == nil {
			child.Process.Kill()
			_ = child.Wait()
		}
	})
	line, err := bufio.NewReader(out).ReadString('\n')
	require.NoError(t, err)
	run := strings.TrimSpace(line)
	require.Equal(t, root, filepath.Dir(run))
	legacy := filepath.Join(root, "body-aaaaaaaa-1795900000000000000.tmp")
	unrelated := filepath.Join(root, "original.pdf")
	for _, name := range []string{legacy, unrelated} {
		require.NoError(t, os.WriteFile(name, []byte("old"), 0600))
	}
	later := time.Now().Add(time.Minute)
	require.NoError(t, cleanupCacheAt(root, later, true))
	assert.NoFileExists(t, legacy)
	assert.FileExists(t, unrelated)
	count, size, err := GetDiskCacheInfo()
	require.NoError(t, err)
	assert.Equal(t, 2, count)
	assert.EqualValues(t, 8, size)
	// The writer dies without running either request cleanup handler.
	require.NoError(t, child.Process.Kill())
	require.Error(t, child.Wait())
	require.NoError(t, cleanupCacheAt(root, time.Now().Add(-5*time.Minute), false))
	assert.DirExists(t, run)
	require.NoError(t, cleanupCacheAt(root, later, false))
	assert.NoDirExists(t, run)
	assert.FileExists(t, unrelated)
	count, size, err = GetDiskCacheInfo()
	require.NoError(t, err)
	assert.Zero(t, count)
	assert.Zero(t, size)
}

func TestNewReplayableBodyReaderKeepsStorageLifecycleWithCaller(t *testing.T) {
	payload := []byte(`{"model":"test-model","input":"hello"}`)
	storage, err := CreateBodyStorage(payload)
	require.NoError(t, err)
	defer storage.Close()

	body := NewReplayableBodyReader(storage)
	assert.EqualValues(t, len(payload), body.Size())
	_, exposesCloser := any(body).(io.Closer)
	assert.False(t, exposesCloser, "the request body must not expose the storage closer")

	req, err := http.NewRequest(http.MethodPost, "https://example.com", body)
	require.NoError(t, err)
	require.NoError(t, req.Body.Close())

	replayBody, err := body.NewReader()
	require.NoError(t, err, "closing the HTTP request body must not close the storage")
	replay, err := io.ReadAll(replayBody)
	require.NoError(t, err)
	require.NoError(t, replayBody.Close())
	assert.Equal(t, payload, replay)

	require.NoError(t, storage.Close())
	_, err = body.NewReader()
	require.ErrorIs(t, err, ErrStorageClosed)
}
