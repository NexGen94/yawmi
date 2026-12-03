import Domain

/// Placeholder for the offline event queue and sync client (Task 22).
///
/// It exists now so the package declares both products from the start. Foundation only, like
/// `Domain`.
public enum SyncClient {
    // TODO(Task 22): persistent event queue, batching, resend-safe flush (`POST /v1/events`).
    // Nothing here sends a request yet. When it does, a request carries at most 100 events: the
    // server refuses more (`EventBatch` `maxItems: 100`, D-119, `api/yawmi/limits.py` `MAX_BATCH`).
}
