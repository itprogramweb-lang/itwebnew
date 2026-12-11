import net from "node:net";

export const BROKER_SOCKET = process.env.ITWEB_INFRA_BROKER_SOCKET || "/run/itweb-infra/broker.sock";

export type BrokerActor = {
  id: string;
  email: string;
  role: "super_admin";
  aal: "aal1" | "aal2";
  mfaFresh: boolean;
  confirmed: boolean;
};

export type BrokerResponse = {
  ok: boolean;
  data?: unknown;
  error?: string;
  message?: string;
  status?: number;
  at?: string;
};

export const NOTIFY_SOCKET = process.env.ITWEB_NOTIFY_SOCKET || "/run/itweb-notify/api.sock";

const MAX_RESPONSE = 8 * 1024 * 1024;

/** One request per connection to the local broker (Unix socket only, no network). */
export function callBroker(op: string, args: Record<string, unknown>, actor: BrokerActor, timeoutMs = 30_000, socketPath = BROKER_SOCKET): Promise<BrokerResponse> {
  return new Promise((resolve) => {
    let settled = false;
    let size = 0;
    const chunks: Buffer[] = [];
    const finish = (value: BrokerResponse) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    const socket = net.createConnection({ path: socketPath });
    socket.setTimeout(timeoutMs, () => finish({ ok: false, error: "broker_timeout", message: "broker ไม่ตอบสนองภายในเวลาที่กำหนด", status: 504 }));
    socket.on("connect", () => {
      socket.write(JSON.stringify({ op, args, actor }) + "\n");
    });
    socket.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE) {
        finish({ ok: false, error: "broker_response_too_large", message: "ข้อมูลจาก broker ใหญ่เกินกำหนด", status: 502 });
        return;
      }
      chunks.push(chunk);
    });
    socket.on("end", () => {
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString("utf8")) as BrokerResponse);
      } catch {
        finish({ ok: false, error: "broker_bad_response", message: "ข้อมูลจาก broker ไม่ถูกต้อง", status: 502 });
      }
    });
    socket.on("error", () =>
      finish({ ok: false, error: "broker_unavailable", message: "ไม่สามารถเชื่อมต่อ infrastructure broker บนเครื่องนี้ได้", status: 503 }));
  });
}
