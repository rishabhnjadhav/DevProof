import type { LogSection } from "./types";
import { byteSize } from "./utils";

const API_LOG = `2026-11-24T09:41:12.884Z INFO  [api] starting order-service v2.4.0
2026-11-24T09:41:12.901Z INFO  [config] environment=staging region=eu-west-1
2026-11-24T09:41:13.102Z DEBUG [db] connecting postgres://app_user:SupabaseDevPass123@db.internal:5432/orders
2026-11-24T09:41:13.455Z INFO  [db] connection pool ready (size=10)
2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
    at async createOrder (src/orders/service.ts:142:11)
    at async handler (src/routes/orders.ts:56:5)
2026-11-24T09:41:15.442Z WARN  [retry] upstream payment gateway slow (attempt 1/3)
2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyIsImlhdCI6MTczMjQ1fQ.7xK9mQ2vR8sL4pN1cT6bY3wA5zE0hJ2u
2026-11-24T09:41:16.010Z ERROR [api] POST /v1/orders failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
    at async createOrder (src/orders/service.ts:142:11)
    at async handler (src/routes/orders.ts:56:5)
2026-11-24T09:41:16.220Z INFO  [oncall] paging oncall@acme.dev
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE`;

const WORKER_LOG = `2026-11-24T09:42:02.110Z INFO  [worker] processing 12 queued orders
2026-11-24T09:42:02.334Z ERROR [worker] job 8812 failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
    at processOrder (src/worker/process.ts:38:7)
2026-11-24T09:42:02.336Z WARN  [queue] retry 1/3 in 500ms
2026-11-24T09:42:03.012Z ERROR [worker] job 8813 failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
    at processOrder (src/worker/process.ts:38:7)
2026-11-24T09:42:03.340Z ERROR [redis] command timed out after 2000ms
2026-11-24T09:42:03.341Z WARN  [queue] pausing consumer for 30s`;

export const SAMPLE_SECTIONS: LogSection[] = [
  {
    id: "sample-api",
    name: "orders-api.log",
    source: "upload",
    content: API_LOG,
    createdAt: "2026-11-24T09:42:30.000Z",
    fileName: "orders-api.log",
    bytes: byteSize(API_LOG),
  },
  {
    id: "sample-worker",
    name: "worker.log",
    source: "upload",
    content: WORKER_LOG,
    createdAt: "2026-11-24T09:42:31.000Z",
    fileName: "worker.log",
    bytes: byteSize(WORKER_LOG),
  },
];

export const SAMPLE_LOG_TEXT = `${API_LOG}\n\n${WORKER_LOG}`;

export function getSampleSections(): LogSection[] {
  return SAMPLE_SECTIONS.map((section) => ({ ...section }));
}
