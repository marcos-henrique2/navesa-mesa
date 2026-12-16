import { test } from "node:test";
import assert from "node:assert/strict";
import { filtrarBreadcrumb, limparSpanSupabase, semQuerySupabase } from "@/lib/sentry/breadcrumbs";

test("semQuerySupabase: tira a query só de *.supabase.co", () => {
  assert.equal(
    semQuerySupabase("https://abc.supabase.co/rest/v1/veiculos?placa=eq.ABC1D23&select=*"),
    "https://abc.supabase.co/rest/v1/veiculos",
  );
  assert.equal(semQuerySupabase("https://parallelum.com.br/fipe?x=1"), "https://parallelum.com.br/fipe?x=1");
  assert.equal(semQuerySupabase("/api/chat?x=1"), "/api/chat?x=1");
});

test("filtrarBreadcrumb: fetch/xhr pro Supabase perde a query", () => {
  const b = filtrarBreadcrumb({
    category: "fetch",
    data: { method: "GET", url: "https://abc.supabase.co/rest/v1/leads?nome=ilike.*Jo%C3%A3o*", status_code: 200 },
  });
  assert.equal(b?.data?.url, "https://abc.supabase.co/rest/v1/leads");
  assert.equal(b?.data?.status_code, 200);
});

test("filtrarBreadcrumb: formato do Node (query em http.query) também é limpo", () => {
  const b = filtrarBreadcrumb({
    category: "http",
    data: { url: "https://abc.supabase.co/rest/v1/veiculos", "http.query": "?placa=eq.ABC1D23", "http.fragment": "#x", status_code: 200 },
  });
  assert.equal(b?.data?.url, "https://abc.supabase.co/rest/v1/veiculos");
  assert.equal(b?.data?.["http.query"], undefined);
  assert.equal(b?.data?.["http.fragment"], undefined);
  assert.equal(b?.data?.status_code, 200);
  const outro = { category: "http", data: { url: "https://parallelum.com.br/fipe", "http.query": "?x=1" } };
  assert.deepEqual(filtrarBreadcrumb(outro), outro);
});

test("filtrarBreadcrumb: console abaixo de warning sai; warning/error ficam", () => {
  assert.equal(filtrarBreadcrumb({ category: "console", level: "log", message: "x" }), null);
  assert.equal(filtrarBreadcrumb({ category: "console", level: "info", message: "x" }), null);
  assert.equal(filtrarBreadcrumb({ category: "console", level: "debug", message: "x" }), null);
  assert.equal(filtrarBreadcrumb({ category: "console", message: "x" }), null);
  assert.ok(filtrarBreadcrumb({ category: "console", level: "warning", message: "x" }));
  assert.ok(filtrarBreadcrumb({ category: "console", level: "error", message: "x" }));
});

test("filtrarBreadcrumb: navegação e cliques passam intactos", () => {
  const nav = { category: "navigation", data: { from: "/", to: "/veiculos" } };
  assert.deepEqual(filtrarBreadcrumb(nav), nav);
});

test("limparSpanSupabase: span http.client do navegador perde a query", () => {
  const span = {
    span_id: "1",
    op: "http.client",
    description: "GET https://abc.supabase.co/rest/v1/veiculos",
    data: {
      url: "https://abc.supabase.co/rest/v1/veiculos?placa=eq.ABC1D23",
      "http.url": "https://abc.supabase.co/rest/v1/veiculos?placa=eq.ABC1D23",
      "http.query": "?placa=eq.ABC1D23",
      "http.fragment": "#x",
      "http.method": "GET",
      "server.address": "abc.supabase.co",
    },
  };
  const out = limparSpanSupabase(span);
  assert.deepEqual(out.data, {
    url: "https://abc.supabase.co/rest/v1/veiculos",
    "http.url": "https://abc.supabase.co/rest/v1/veiculos",
    "http.method": "GET",
    "server.address": "abc.supabase.co",
  });
  assert.equal(out.span_id, "1");
  assert.equal(out.description, "GET https://abc.supabase.co/rest/v1/veiculos");
  // não muta o original
  assert.equal(span.data["http.query"], "?placa=eq.ABC1D23");
});

test("limparSpanSupabase: span do servidor (url.full, url.query, http.target)", () => {
  const out = limparSpanSupabase({
    description: "GET https://abc.supabase.co/rest/v1/vendas?cliente=ilike.*Jo%C3%A3o*",
    data: {
      "url.full": "https://abc.supabase.co/rest/v1/vendas?cliente=ilike.*Jo%C3%A3o*",
      "url.query": "cliente=ilike.*Jo%C3%A3o*",
      "http.target": "/rest/v1/vendas?cliente=ilike.*Jo%C3%A3o*",
      "http.status_code": 200,
    },
  });
  assert.deepEqual(out, {
    description: "GET https://abc.supabase.co/rest/v1/vendas",
    data: {
      "url.full": "https://abc.supabase.co/rest/v1/vendas",
      "http.target": "/rest/v1/vendas",
      "http.status_code": 200,
    },
  });
});

test("limparSpanSupabase: outros hosts e spans sem URL passam intactos", () => {
  const fipe = { data: { url: "https://parallelum.com.br/fipe?x=1", "http.query": "?x=1" }, description: "GET https://parallelum.com.br/fipe?x=1" };
  assert.equal(limparSpanSupabase(fipe), fipe);
  const nav = { data: { "sentry.op": "navigation" }, description: "/veiculos" };
  assert.equal(limparSpanSupabase(nav), nav);
  const semData = { description: "x" } as { data?: Record<string, unknown>; description?: string };
  assert.equal(limparSpanSupabase(semData), semData);
});
