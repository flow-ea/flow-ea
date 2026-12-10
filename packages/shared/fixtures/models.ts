import { readFileSync } from 'node:fs';
import { metamodelDocument, type MetamodelDocument } from '../src/document.js';

/** Copies of models from flow-ea/flow-models, for tests (see README.md). */
export const MODEL_NAMES = ['enterprise-basics', 'leanix-v4'] as const;
export const model = (name: (typeof MODEL_NAMES)[number]): MetamodelDocument =>
  metamodelDocument.parse(JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8')));
