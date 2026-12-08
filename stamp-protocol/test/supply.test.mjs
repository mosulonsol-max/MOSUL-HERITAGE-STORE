import test from 'node:test';
import assert from 'node:assert/strict';
import {supplyCapRaw,validateSupply} from '../src/supply.mjs';
test('exact supply at all supported precisions',()=>{for(let d=0;d<=9;d++)assert.equal(supplyCapRaw(d),1000000n*10n**BigInt(d));});
test('reject unsupported precision',()=>{for(const d of [-1,10,1.5,'6',NaN,undefined])assert.throws(()=>supplyCapRaw(d));});
test('reject supply deviation and invalid minimum',()=>{const good={decimals:6,maxSupplyRaw:1000000000000n,minBurnRaw:1n};assert.equal(validateSupply(good),good.maxSupplyRaw);for(const patch of [{maxSupplyRaw:good.maxSupplyRaw+1n},{maxSupplyRaw:good.maxSupplyRaw-1n},{minBurnRaw:0n},{minBurnRaw:good.maxSupplyRaw+1n},{minBurnRaw:1}])assert.throws(()=>validateSupply({...good,...patch}));});
