// D3 (docs/FEATURE_REGISTRY.md): writes web/features.js from src/features/*.ts. Run after adding or changing a feature.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { featuresJs } from '../src/features/web.ts';

const out = join(import.meta.dirname, '..', 'web', 'features.js');
writeFileSync(out, featuresJs());
console.log(`wrote ${out}`);
