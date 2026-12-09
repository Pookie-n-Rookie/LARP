import http from 'k6/http';
import { check, sleep } from 'k6';

// Baseline load test: ramp to 100 VUs, hold for 1 minute, ramp down.
// Run against LARP proxy at localhost:8080.
// Usage: k6 run scripts/k6/basic_load.js

export const options = {
  stages: [
    { duration: '15s', target: 10  },
    { duration: '30s', target: 100 },
    { duration: '60s', target: 100 },
    { duration: '15s', target: 0   },
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed:   ['rate<0.01'],
  },
};

export default function () {
  const res = http.get('http://localhost:8080/');
  check(res, {
    'status 200': (r) => r.status === 200,
    'latency < 200ms': (r) => r.timings.duration < 200,
  });
  sleep(0.1);
}
