import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const target='apps/web/tokenade.wasm'
execFileSync('rustc',['--edition=2024','--crate-type=cdylib','--target=wasm32-unknown-unknown',
  '-Cpanic=abort','-Copt-level=z','-Clto=yes','-Cstrip=symbols','-Clink-arg=--import-memory',
  '-Clink-arg=--max-memory=2097152','-Clink-arg=-zstack-size=65536',
  'plugins/tokenade/lib.rs','-o',target],{stdio:'inherit'})
console.log(target,createHash('sha256').update(readFileSync(target)).digest('hex'))
