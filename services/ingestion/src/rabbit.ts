import amqp, { type Channel, type ChannelModel } from "amqplib";

const RABBITMQ_URL = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";
const EXCHANGE_NAME = process.env.EXCHANGE_NAME ?? "transaction.incoming";

let connection: ChannelModel | null = null;
let channel: Channel | null = null;

/**
 * Connect to RabbitMQ with a simple retry loop. Containers start in parallel,
 * so the broker may not be ready the instant this service boots — we wait.
 */
export async function connectRabbit(retries = 10, delayMs = 3000): Promise<Channel> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      connection = await amqp.connect(RABBITMQ_URL);
      channel = await connection.createChannel();

      // A "topic" exchange lets us route by pattern later if we want to.
      // durable:true means the exchange survives a broker restart.
      await channel.assertExchange(EXCHANGE_NAME, "topic", { durable: true });

      connection.on("error", (err) => console.error(JSON.stringify({ level: "error", msg: "rabbit connection error", error: err.message })));
      connection.on("close", () => console.warn(JSON.stringify({ level: "warn", msg: "rabbit connection closed" })));

      console.log(JSON.stringify({ level: "info", msg: "connected to rabbitmq", exchange: EXCHANGE_NAME }));
      return channel;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({ level: "warn", msg: "rabbit connect failed, retrying", attempt, retries, error: message }));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("Could not connect to RabbitMQ after multiple attempts");
}

/** Publish a message to the exchange with a routing key. */
export function publish(routingKey: string, payload: unknown): boolean {
  if (!channel) throw new Error("RabbitMQ channel not initialised");
  const body = Buffer.from(JSON.stringify(payload));
  // persistent:true asks the broker to write the message to disk.
  return channel.publish(EXCHANGE_NAME, routingKey, body, { persistent: true, contentType: "application/json" });
}

export async function closeRabbit(): Promise<void> {
  try {
    await channel?.close();
    await connection?.close();
  } catch {
    /* already closed */
  }
}
