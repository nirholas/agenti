import * as C from 'viem/chains'
import {createPublicClient,http,fallback} from 'viem'
const M={id:'0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',rep:'0x8004BAa17C55a88189AE136b182e5fdA19dE9b63'}, T={id:'0x8004A818BFB912233c491871b3d84c89A494BD9e',rep:'0x8004B663056A597Dffe9eCcC1965A193B7388713'}
const V=process.argv.slice(2)
const main='mainnet base arbitrum polygon optimism bsc avalanche linea scroll zksync mantle fantom gnosis celo moonbeam abstract taiko soneium monad metis xLayer megaeth goat skaleBase sonic'.split(' '), test='sepolia baseSepolia arbitrumSepolia optimismSepolia polygonAmoy bscTestnet lineaSepolia avalancheFuji celoSepolia scrollSepolia monadTestnet'.split(' ')
const gv=[{name:'getVersion',type:'function',stateMutability:'pure',inputs:[],outputs:[{type:'string'}]}]
await Promise.all([...main.map(n=>[n,M,V[0]]),...test.map(n=>[n,T,V[1]])].map(async([n,a,v])=>{const c=C[n];if(!c)return console.log(n,'NOT IN VIEM')
 const p=createPublicClient({chain:c,transport:http(undefined,{timeout:15000,retryCount:2})})
 const code=async x=>{try{const r=await p.getCode({address:x});return r?'code':'NONE'}catch(e){return 'ERR '+(e.shortMessage||e.message).slice(0,40)}}
 const ver=await p.readContract({address:a.id,abi:gv,functionName:'getVersion'}).catch(()=>'-')
 console.log(n,c.id,'id',await code(a.id),'v'+ver,'rep',await code(a.rep),'val',v?await code(v):'-')}))
