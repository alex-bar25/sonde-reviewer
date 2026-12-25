package session

import (
	"sync"
	"time"
)

type Registry struct {
	mu        sync.Mutex
	sessions  map[string]time.Time
	limit     int
	idleAfter time.Duration
}

func NewRegistry(limit int, idleAfter time.Duration) *Registry {
	return &Registry{sessions: make(map[string]time.Time), limit: limit, idleAfter: idleAfter}
}

func (r *Registry) Touch(id string, now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sessions[id] = now
}

func (r *Registry) Size() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.sessions)
}
