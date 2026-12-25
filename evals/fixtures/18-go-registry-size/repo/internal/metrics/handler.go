package metrics

import (
	"fmt"
	"net/http"

	"example.com/portal/internal/session"
)

func Handler(registry *session.Registry) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "portal_sessions %d\n", registry.Size())
	}
}
