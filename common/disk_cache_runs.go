package common

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

const ownerMarker = ".owner"

var (
	cacheRunMu sync.Mutex
	// Keep the lock for the entire process, including long requests that reopen a file later.
	cacheOwners   = make(map[string]*os.File)
	cacheFilename = regexp.MustCompile(`^(body|file)-[a-f0-9]{8}-[0-9]{19}\.tmp$`)
)

func writableCacheRun(root string) (string, error) {
	cacheRunMu.Lock()
	defer cacheRunMu.Unlock()
	if owner := cacheOwners[root]; owner != nil {
		if _, err := os.Stat(owner.Name()); err == nil {
			return filepath.Dir(owner.Name()), nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		owner.Close()
		delete(cacheOwners, root)
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	dir := filepath.Join(root, "run-"+uuid.NewString())
	if err := os.Mkdir(dir, 0700); err != nil {
		return "", err
	}
	owner, err := os.OpenFile(filepath.Join(dir, ownerMarker), os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err == nil {
		err = lockCacheOwner(owner)
	}
	if err != nil {
		if owner != nil {
			owner.Close()
			os.Remove(owner.Name())
		}
		os.Remove(dir)
		return "", err
	}
	cacheOwners[root] = owner
	return dir, nil
}

func cacheRun(entry os.DirEntry) bool {
	name := entry.Name()
	if !entry.IsDir() || len(name) != 40 || !strings.HasPrefix(name, "run-") {
		return false
	}
	_, err := uuid.Parse(name[4:])
	return err == nil
}

func pruneCacheRun(dir string) error {
	marker := filepath.Join(dir, ownerMarker)
	info, err := os.Lstat(marker)
	if errors.Is(err, os.ErrNotExist) {
		// A process can exit between mkdir and creation of its marker. Remove only an empty directory.
		entries, readErr := os.ReadDir(dir)
		if readErr == nil && len(entries) == 0 {
			return os.Remove(dir)
		}
		return readErr
	}
	if err != nil || !info.Mode().IsRegular() {
		return err
	}
	owner, err := os.OpenFile(marker, os.O_RDWR, 0)
	if err != nil {
		return err
	}
	if lockCacheOwner(owner) != nil {
		owner.Close()
		return nil
	}
	entries, err := os.ReadDir(dir)
	empty := err == nil
	for _, entry := range entries {
		if entry.Name() == ownerMarker {
			continue
		}
		if !entry.Type().IsRegular() || !cacheFilename.MatchString(entry.Name()) {
			empty = false
			continue
		}
		if removeErr := os.Remove(filepath.Join(dir, entry.Name())); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			err = removeErr
			empty = false
		}
	}
	owner.Close()
	if empty {
		if err = os.Remove(marker); err == nil {
			err = os.Remove(dir)
		}
	}
	return err
}

func cleanupCacheAt(root string, before time.Time, includeLegacy bool) error {
	entries, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var failed error
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil || !info.ModTime().Before(before) {
			continue
		}
		path := filepath.Join(root, entry.Name())
		switch {
		case cacheRun(entry):
			err = pruneCacheRun(path)
		case includeLegacy && info.Mode().IsRegular() && cacheFilename.MatchString(entry.Name()):
			// Previous versions used flat files without ownership locks. Retain their startup/admin policy.
			err = os.Remove(path)
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			failed = err
		}
	}
	return failed
}

func CleanupOldDiskCacheFiles(maxAge time.Duration) error {
	return cleanupCacheAt(GetDiskCacheDir(), time.Now().Add(-maxAge), true)
}

func StartDiskCacheCleanup() {
	const grace = 5 * time.Minute
	if err := CleanupOldDiskCacheFiles(grace); err != nil {
		SysError("disk cache cleanup: " + err.Error())
	}
	go func() {
		ticker := time.NewTicker(grace)
		defer ticker.Stop()
		for now := range ticker.C {
			if err := cleanupCacheAt(GetDiskCacheDir(), now.Add(-grace), false); err != nil {
				SysError("disk cache cleanup: " + err.Error())
			}
		}
	}()
}

// Count both layouts. Locks, unrelated files and symbolic links do not consume the portal's cache quota.
func GetDiskCacheInfo() (count int, size int64, err error) {
	root := GetDiskCacheDir()
	entries, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) {
		return 0, 0, nil
	}
	countFile := func(entry os.DirEntry) {
		if entry.Type().IsRegular() && cacheFilename.MatchString(entry.Name()) {
			if info, err := entry.Info(); err == nil {
				count++
				size += info.Size()
			}
		}
	}
	for _, entry := range entries {
		if cacheRun(entry) {
			files, readErr := os.ReadDir(filepath.Join(root, entry.Name()))
			if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
				return count, size, readErr
			}
			for _, file := range files {
				countFile(file)
			}
		} else {
			countFile(entry)
		}
	}
	return count, size, err
}
