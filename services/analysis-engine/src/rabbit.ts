import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";

const RABBITMQ_URL = process.env.RABBITMQ_URL ?? "amqp://guest:guest@localhost:5672";
const EXCHANGE_NAME = process.env.EXCHANGE_NAME ?? "transaction.incoming";
const QUEUE_NAME = process.env.QUEUE_NAME ?? "transaction.analysis";

let connection: ChannelModel | null = null;
let channel: Channel | null = null;

export async function connectRabbit(retries = 10, delayMs = 3000): Promise<Channel> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      connection = await amqp.connect(RABBITMQ_URL);
      channel = await connection.createChannel();

      await channel.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
      await channel.assertQueue(QUEUE_NAME, { durable: true });
      // "#" binds ALL routing keys, so every network's transactions arrive here.
      await channel.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "#");

      // Only hand us one unacked message at a time — even backpressure.
      await channel.prefetch(1);

      console.log(JSON.stringify({ level: "info", msg: "connected to rabbitmq", queue: QUEUE_NAME }));
      return channel;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(JSON.stringify({ level: "warn", msg: "rabbit connect failed, retrying", attempt, error: message }));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("Could not connect to RabbitMQ after multiple attempts");
}

/** Register the message handler. The handler decides ack vs. nack. */
export function consume(handler: (msg: ConsumeMessage) => Promise<void>): void {
  if (!channel) throw new Error("Channel not initialised");
  const ch = channel;
  ch.consume(QUEUE_NAME, async (msg) => {
    if (!msg) return;
    try {
      await handler(msg);
      ch.ack(msg);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ level: "error", msg: "handler failed", error: message }));
      // requeue:false -> drop it (in production you'd route to a dead-letter queue).
      ch.nack(msg, false, false);
    }
  });
}

export async function closeRabbit(): Promise<void> {
  try {
    await channel?.close();
    await connection?.close();
  } catch {
    /* already closed */
  }
}
