/**
 * Arcane API types generated from the vendored OpenAPI spec
 * (_docs/arcane-openapi.json, Arcane ARCANE_API_TARGET). Regenerate with
 * `npm run generate-types` after updating the spec. Tool formatters read
 * responses through these so a field Arcane doesn't return fails `tsc`.
 */
import type { components, operations } from "./generated/arcane-api.js";

export type Schemas = components["schemas"];

/** JSON body of an operation's 200 response, by operationId. */
export type ResponseOf<Op extends keyof operations> = operations[Op] extends {
  responses: { 200: { content: { "application/json": infer B } } };
}
  ? B
  : never;
