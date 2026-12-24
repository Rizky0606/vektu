// actionFields versi standalone: menurunkan atribut input HTML
// (maxLength, min/max, required, type) langsung dari skema Zod request
// tiap action, agar batas form dan validasi tidak pernah berbeda.
// Di versi Space ini macro build-time; di sini derivasi runtime dari
// JSON Schema yang dihasilkan Zod — hasil atributnya sama.

import { z } from "zod";
import { Actions } from "./core/actions";

interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  maxLength?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  [key: string]: unknown;
}

export interface FieldProps {
  maxLength?: number;
  minLength?: number;
  min?: number;
  max?: number;
  required?: boolean;
  type?: string;
  [child: string]: FieldProps | number | boolean | string | undefined;
}

/**
 * Node field bersarang (FIELDS.<action>.<field>.<anak>) yang di-spread ke
 * input. Bentuknya diturunkan runtime dari skema Zod, jadi tipenya longgar
 * di titik ini; atribut yang dihasilkan tetap persis dari skema.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FieldTree = any;

function unwrap(schema: JsonSchema): JsonSchema {
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants?.length) {
    const nonNull = variants.find((v) => v.type !== "null") ?? variants[0];
    if (nonNull) return { ...nonNull, ...schema, anyOf: undefined, oneOf: undefined };
  }
  return schema;
}

function buildNode(raw: JsonSchema, required: boolean): FieldProps {
  const schema = unwrap(raw);
  const node: FieldProps = {};
  if (required) node.required = true;
  if (typeof schema.maxLength === "number") node.maxLength = schema.maxLength;
  if (typeof schema.minLength === "number" && schema.minLength > 0) {
    node.minLength = schema.minLength;
  }
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "number" || type === "integer") {
    node.type = "number";
    if (typeof schema.minimum === "number") node.min = schema.minimum;
    if (typeof schema.maximum === "number") node.max = schema.maximum;
    if (typeof schema.exclusiveMinimum === "number") node.min = schema.exclusiveMinimum;
    if (typeof schema.exclusiveMaximum === "number") node.max = schema.exclusiveMaximum;
  }
  const props = schema.properties
    ?? (schema.items ? unwrap(schema.items).properties : undefined);
  const requiredKeys = new Set(
    schema.required
      ?? (schema.items ? unwrap(schema.items).required : undefined)
      ?? [],
  );
  if (props) {
    for (const [key, child] of Object.entries(props)) {
      node[key] = buildNode(child, requiredKeys.has(key));
    }
  }
  return node;
}

type Fields = Record<string, FieldTree>;

let cached: Fields | null = null;

/** Peta FIELDS.<action>.<field> berisi atribut input + node anak bersarang. */
export function actionFields(): Fields {
  if (cached) return cached;
  const out: Fields = {};
  for (const [name, def] of Object.entries(Actions)) {
    try {
      const json = z.toJSONSchema(def.request) as JsonSchema;
      out[name] = buildNode(json, false) as FieldTree;
    } catch {
      out[name] = {} as FieldTree;
    }
  }
  cached = out;
  return out;
}
