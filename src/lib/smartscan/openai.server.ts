import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { smartScanAnalysisSchema, type SmartScanAnalysis } from "./schema";

const MAX_ATTEMPTS = 2;
const TIMEOUT_MS = 45_000;

export type SmartScanImageInput = { signedUrl: string; label: string };
export type SmartScanAiUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  model: string;
  latencyMs: number;
};

export class SmartScanAiError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "SmartScanAiError";
  }
}

function env(name: "OPENAI_API_KEY" | "OPENAI_VISION_MODEL") {
  const value = process.env[name]?.trim();
  if (!value) throw new SmartScanAiError(`Configuração obrigatória ausente: ${name}.`);
  return value;
}

function retryable(error: unknown) {
  if (error instanceof OpenAI.APIError)
    return (
      error.status === 408 || error.status === 409 || error.status === 429 || error.status >= 500
    );
  return error instanceof Error && /timeout|network|fetch/i.test(error.message);
}

export async function analyzeSmartScanImages(
  images: SmartScanImageInput[],
): Promise<{ analysis: SmartScanAnalysis; usage: SmartScanAiUsage }> {
  if (!images.length) throw new SmartScanAiError("Inclua pelo menos uma fotografia da embalagem.");
  const apiKey = env("OPENAI_API_KEY");
  const model = env("OPENAI_VISION_MODEL");
  const client = new OpenAI({ apiKey, timeout: TIMEOUT_MS, maxRetries: 0 });
  const startedAt = Date.now();
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await client.responses.parse({
        model,
        input: [
          {
            role: "system",
            content:
              "Você cataloga produtos brasileiros apenas com evidências visíveis nas imagens. Não invente GTIN, lote, validade, composição, informação nutricional, alegação comercial, NCM, CEST ou informação tributária. Para dado não legível ou não visível, use null. source=image apenas quando estiver legível; source=ai_suggestion apenas para inferência não factual. Preserve a distinção entre peso, volume e unidade.",
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: "Analise todas estas fotos da mesma embalagem. Extraia somente dados observáveis e devolva o objeto estruturado.",
              },
              ...images.map((image) => ({
                type: "input_image" as const,
                image_url: image.signedUrl,
                detail: "high" as const,
              })),
            ],
          },
        ],
        text: { format: zodTextFormat(smartScanAnalysisSchema, "smartscan_product") },
      });
      if (!response.output_parsed)
        throw new SmartScanAiError("A IA não retornou uma análise estruturada.");
      return {
        analysis: response.output_parsed,
        usage: {
          inputTokens: response.usage?.input_tokens ?? null,
          outputTokens: response.usage?.output_tokens ?? null,
          model,
          latencyMs: Date.now() - startedAt,
        },
      };
    } catch (error) {
      lastError = error;
      if (attempt === MAX_ATTEMPTS || !retryable(error)) break;
      await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }
  }
  throw new SmartScanAiError(
    "Não foi possível analisar as imagens agora. O cadastro manual continua disponível.",
    retryable(lastError),
  );
}
