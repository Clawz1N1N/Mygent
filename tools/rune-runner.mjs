// Development-only Cargo runner. Keep out of the desktop package.
// Cargo supplies the trusted local Mygent executable and its test arguments.
import {resolve,basename} from 'node:path'
import {runRune} from './start-rune.mjs'
const [file,...args]=process.argv.slice(2)
if(!file||!/^(mygent-rune|mygent_ui-[0-9a-f]+)(\.exe)?$/i.test(basename(file)))throw Error('Expected Mygent Rune executable')
process.exitCode=await runRune(resolve(file),args)
