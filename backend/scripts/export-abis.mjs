// Salin ABI hasil `forge build` (contracts/out) ke src/chain/abis/*.json.
import { readFileSync, writeFileSync } from 'node:fs';

for (const name of ['DeviceRegistry', 'CampaignEscrow', 'MockUSDC']) {
  const artifact = JSON.parse(readFileSync(new URL(`../../contracts/out/${name}.sol/${name}.json`, import.meta.url)));
  writeFileSync(new URL(`../src/chain/abis/${name}.json`, import.meta.url), JSON.stringify(artifact.abi, null, 2) + '\n');
  console.log(`exported ${name} (${artifact.abi.length} entries)`);
}
