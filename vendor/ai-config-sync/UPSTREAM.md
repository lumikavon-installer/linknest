# AI Config Manager Rust integration

Production sources copied from `ai-config-manager/integrations/rust` (crate
`ai-config-sync` 0.1.0) on 2026-11-16. MIT copyright and license are in LICENSE.
This snapshot makes LinkNest builds independent of a neighboring checkout.
The upstream application/core integration tests and their path-only development
dependency are excluded; LinkNest tests its adapter and storage integration.
The included focused test uses a synthetic local manager to check startup retry,
callback re-registration, retained user choices, and authenticated online status.

Local additions: `manager_status()` exposes an authenticated ping result, its
check timestamp and socket endpoint, without exposing credentials. Ping I/O has
a two-second deadline; ordinary registration and sync keep upstream deadlines.
All registration, encryption, scheduling, callback and merge behavior is upstream.
LinkNest's local CLI also reuses the Windows private-directory creator and ACL
validator through two small public helpers. Existing shared directories are
rejected without changing their permissions; a Windows test checks this boundary.
On Unix, long callback paths fall back to a private directory under canonical
`/tmp` when the system temporary directory is also too long (macOS runners).
Tests canonicalize temporary directories before checking the no-symlink policy.

Optional `ConfigAdapter::initial_updated_at()` timestamps existing user records
when first registered; default preferences and empty navigation retain the epoch.
The SDK validates supplied timestamps and preserves metadata on later starts.
`start_with_manager_directory` and `manager_status_with_directory` support an
explicit private local manager directory, so integration tests never register
their synthetic navigation with the user's running manager.
