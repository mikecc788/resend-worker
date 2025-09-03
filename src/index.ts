// src/index.ts

type MaybeString = string | undefined | null;
type MaybeStringOrArray = string | string[] | undefined | null;

function toArray(val: MaybeStringOrArray): string[] | undefined {
  if (val == null) return undefined;
  if (Array.isArray(val)) return val;
  const s = String(val).trim();
  return s ? [s] : undefined;
}

function jsonResponse(obj: unknown, status = 200, cors = "*") {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": cors,
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
}

export interface Env {
  RESEND_API_KEY: string;
  // 可选：限制允许的来源，部署前在 Dashboard 或 wrangler.toml 的 vars 设置
  // ALLOWED_ORIGIN?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin") || "*";
    const allowOrigin = (env as any).ALLOWED_ORIGIN || origin || "*";

    // 1) 处理预检
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": allowOrigin,
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
        },
      });
    }

    // 2) 健康检查 / 其他方法
    if (request.method !== "POST") {
      return jsonResponse(
        {
          ok: true,
          message: "Resend email API is running. Use POST with JSON body.",
        },
        200,
        allowOrigin
      );
    }

    // 3) 读取并校验请求体
    let body: any;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, allowOrigin);
    }

    const {
      from,
      to,
      cc,
      bcc,
      subject,
      html,
      text,
      reply_to, // string | string[]
      scheduled_at, // ISO strings
      attachments, // [{ filename, content, path, content_type }]
      headers, // Record<string,string>
    }: {
      from?: MaybeString;
      to?: MaybeStringOrArray;
      cc?: MaybeStringOrArray;
      bcc?: MaybeStringOrArray;
      subject?: MaybeString;
      html?: MaybeString;
      text?: MaybeString;
      reply_to?: MaybeStringOrArray;
      scheduled_at?: MaybeString;
      attachments?: Array<{
        filename?: string;
        content?: string; // base64
        path?: string; // 公网可访问的文件 URL（Resend 会拉取）
        content_type?: string;
      }>;
      headers?: Record<string, string>;
    } = body || {};

    // 最少需要：收件人 + 主题 + 文本或HTML
    const toArr = toArray(to);
    if (!toArr?.length) {
      return jsonResponse({ ok: false, error: "`to` is required" }, 422, allowOrigin);
    }
    if (!subject) {
      return jsonResponse({ ok: false, error: "`subject` is required" }, 422, allowOrigin);
    }
    if (!html && !text) {
      return jsonResponse({ ok: false, error: "Either `html` or `text` is required" }, 422, allowOrigin);
    }

    // 默认发件人（未验证域名可先用 Resend 的测试地址）
    const finalFrom = from ?? "Acme <onboarding@resend.dev>";

    // 4) 调 Resend API
    const payload: any = {
      from: finalFrom,
      to: toArr,
      subject,
      html,
      text,
    };

    const ccArr = toArray(cc);
    const bccArr = toArray(bcc);
    const replyToArr = toArray(reply_to);
    if (ccArr?.length) payload.cc = ccArr;
    if (bccArr?.length) payload.bcc = bccArr;
    if (replyToArr?.length) payload.reply_to = replyToArr;
    if (scheduled_at) payload.scheduled_at = scheduled_at;
    if (attachments?.length) payload.attachments = attachments;
    if (headers && typeof headers === "object") payload.headers = headers;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const textResp = await res.text();
    // Resend 通常返回 JSON；为稳妥直接透传字符串
    if (!res.ok) {
      return jsonResponse(
        { ok: false, status: res.status, error: textResp },
        res.status,
        allowOrigin
      );
    }
    // 正常返回
    try {
      return jsonResponse({ ok: true, result: JSON.parse(textResp) }, res.status, allowOrigin);
    } catch {
      return jsonResponse({ ok: true, result: textResp }, res.status, allowOrigin);
    }
  },
};