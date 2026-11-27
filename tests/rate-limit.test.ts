import { afterEach, describe, expect, it, vi } from "vitest";

import { getClientIp, rateLimit } from "@/lib/rate-limit";

afterEach(() => vi.useRealTimers());

describe("in-process request rate limiting", () => {
  it("allows the configured request count, rejects overflow, and resets after the window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-22T12:00:00.000Z"));
    const key = "phase8-rate-limit-window-test";
    const options = { limit: 2, windowMs: 1_000 };

    expect(rateLimit(key, options)).toMatchObject({ success: true, remaining: 1 });
    expect(rateLimit(key, options)).toMatchObject({ success: true, remaining: 0 });
    expect(rateLimit(key, options)).toMatchObject({ success: false, remaining: 0 });

    vi.advanceTimersByTime(1_001);
    expect(rateLimit(key, options)).toMatchObject({ success: true, remaining: 1 });
  });

  it("uses the first forwarded client address and falls back safely", () => {
    expect(getClientIp(new Request("https://printers.example", {
      headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.2", "x-real-ip": "192.0.2.4" },
    }))).toBe("203.0.113.10");
    expect(getClientIp(new Request("https://printers.example", {
      headers: { "x-real-ip": "192.0.2.4" },
    }))).toBe("192.0.2.4");
    expect(getClientIp(new Request("https://printers.example"))).toBe("unknown");
  });
});
