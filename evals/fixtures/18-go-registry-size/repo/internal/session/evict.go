package session

import "time"

func (r *Registry) EvictIdle(now time.Time) []string {
	r.mu.Lock()
	defer r.mu.Unlock()

	var evicted []string
	for id, seen := range r.sessions {
		if r.Size() <= r.limit {
			break
		}
		if now.Sub(seen) > r.idleAfter {
			delete(r.sessions, id)
			evicted = append(evicted, id)
		}
	}
	return evicted
}
