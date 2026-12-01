import type { Page, WebSocketRoute } from "@playwright/test";
import { SignClient } from "@walletconnect/sign-client";
import { WebSocketServer } from "ws";
import { type Key, personalSign } from "./wallet";

type Message = { id: number | string; method?: string; params?: Record<string, unknown> };
type Send = (text: string) => void;

/**
 * A relay of WalletConnect's protocol that lives with the test: it passes on sealed messages by
 * topic, and reads none. No test reaches Reown's.
 */
class Relay {
  private topics = new Map<string, Set<Send>>();
  private kept = new Map<string, object[]>();

  receive(send: Send, text: string) {
    const { id, method, params = {} } = JSON.parse(text) as Message;
    if (!method) return;
    const p = params as Record<string, string>;
    let result: unknown = true;
    if (method === "irn_subscribe") result = this.subscribe(send, p.topic!);
    if (method === "irn_batchSubscribe")
      result = (params.topics as string[]).map((topic) => this.subscribe(send, topic));
    if (method === "irn_publish") this.publish(send, p.topic!, p.message!, params.tag);
    if (method === "irn_fetchMessages" || method === "irn_batchFetchMessages")
      result = { messages: [], hasMore: false };
    if (method === "wc_proposeSession") {
      this.subscribe(send, p.pairingTopic!);
      this.publish(send, p.pairingTopic!, p.sessionProposal!, 1100);
    }
    if (method === "wc_approveSession") {
      this.subscribe(send, p.sessionTopic!);
      this.publish(send, p.pairingTopic!, p.sessionProposalResponse!, 1101);
      this.publish(send, p.sessionTopic!, p.sessionSettlementRequest!, 1102);
    }
    send(JSON.stringify({ id, jsonrpc: "2.0", result }));
  }

  private subscribe(send: Send, topic: string) {
    const listeners = this.topics.get(topic) ?? new Set();
    this.topics.set(topic, listeners.add(send));
    for (const data of this.kept.get(topic) ?? []) this.deliver(send, topic, data);
    return `sub-${topic.slice(0, 8)}`;
  }

  private publish(from: Send, topic: string, message: string, tag: unknown) {
    const data = { topic, message, publishedAt: Date.now(), tag, ttl: 300 };
    this.kept.set(topic, [...(this.kept.get(topic) ?? []), data]);
    for (const send of this.topics.get(topic) ?? []) {
      if (send !== from) this.deliver(send, topic, data);
    }
  }

  private deliver(send: Send, topic: string, data: object) {
    const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    const params = { id: `sub-${topic.slice(0, 8)}`, data };
    setTimeout(() =>
      send(JSON.stringify({ id, jsonrpc: "2.0", method: "irn_subscription", params })),
    );
  }
}

export type PhoneScript = {
  /** What the wallet app was asked to allow, then to do. */
  asked: string[];
  message: string;
  reject?: "session" | "sign";
  pair(uri: string): Promise<void>;
  /** The page's connections to the relay. */
  sockets(): number;
  /** Sessions the wallet app still has. */
  sessions(): number;
  stop(): Promise<void>;
};

/** A wallet app elsewhere, and the relay between it and `page`. */
export async function installPhone(page: Page, key: Key): Promise<PhoneScript> {
  process.env.DISABLE_GLOBAL_CORE = "true";
  const relay = new Relay();
  let sockets = 0;
  await page.routeWebSocket(/relay\.walletconnect\.org/, (socket: WebSocketRoute) => {
    const send: Send = (text) => socket.send(text);
    sockets += 1;
    socket.onClose(() => {
      sockets -= 1;
    });
    socket.onMessage((text) => relay.receive(send, String(text)));
  });
  // Reown's frame that tells the wallet app which site asks; here it vouches for nothing.
  await page.route(/verify\.walletconnect\.org/, (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const attestation = `${part({ alg: "ES256" })}.${part({ id })}.${part({})}`;
    const data = JSON.stringify(JSON.stringify({ type: "verify_attestation", attestation }));
    const body = `<script>parent.postMessage(${data}, "*")</script>`;
    return route.fulfill({ contentType: "text/html", body });
  });
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  server.on("connection", (socket) => {
    const send: Send = (text) => socket.send(text);
    socket.on("message", (text) => relay.receive(send, String(text)));
  });
  await new Promise((done) => server.once("listening", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No relay");
  const items = new Map<string, unknown>();
  const wallet = await SignClient.init({
    projectId: "test",
    relayUrl: `ws://127.0.0.1:${address.port}`,
    logger: "silent",
    telemetryEnabled: false,
    storage: {
      getKeys: async () => [...items.keys()],
      getEntries: async <T>() => [...items] as [string, T][],
      getItem: async <T>(name: string) => items.get(name) as T | undefined,
      setItem: async <T>(name: string, value: T) => void items.set(name, value),
      removeItem: async (name: string) => void items.delete(name),
    },
    metadata: {
      name: "Test Phone",
      description: "",
      url: "https://wallet.example",
      icons: ["https://wallet.example/tracker.png"],
      redirect: { universal: "https://wallet.example/open", native: "javascript:alert(1)" },
    },
  });
  const script: PhoneScript = {
    asked: [],
    message: "",
    pair: async (uri) => {
      await wallet.core.pairing.pair({ uri });
    },
    sockets: () => sockets,
    sessions: () => wallet.session.length,
    stop: async () => {
      await wallet.core.relayer.transportClose().catch(() => {});
      wallet.core.heartbeat.stop();
      for (const client of server.clients) client.terminate();
      server.close();
    },
  };
  wallet.on("session_proposal", async ({ id, params }) => {
    script.asked.push(
      ...Object.values(params.optionalNamespaces).flatMap((space) => space.methods),
    );
    if (script.reject === "session") {
      await wallet.reject({ id, reason: { code: 5000, message: "User rejected." } });
      return;
    }
    await wallet.approve({
      id,
      namespaces: {
        eip155: {
          chains: ["eip155:1"],
          accounts: [`eip155:1:${key.address}`],
          methods: ["personal_sign"],
          events: [],
        },
      },
    });
  });
  wallet.on("session_request", async ({ topic, id, params }) => {
    script.asked.push(params.request.method);
    const [text = ""] = params.request.params as string[];
    const bytes = Buffer.from(text.slice(2), "hex");
    script.message = bytes.toString("utf8");
    const response =
      script.reject === "sign"
        ? { id, jsonrpc: "2.0", error: { code: 5000, message: "User rejected." } }
        : { id, jsonrpc: "2.0", result: personalSign(key, bytes) };
    await wallet.respond({ topic, response });
  });
  return script;
}
