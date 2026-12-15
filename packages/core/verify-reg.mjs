import { domainSeparator, createPublicClient, http, parseAbi, zeroAddress, zeroHash } from 'viem'
import * as C from 'viem/chains'
const U=async()=>0
const L = {
 ethereum:[C.mainnet,'0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48','0xdAC17F958D2ee523a2206206994597C13D831ec7'],
 base:[C.base,'0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'],
 arbitrum:[C.arbitrum,'0xaf88d065e77c8cC2239327C5EDb3A432268e5831','0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9'],
 polygon:[C.polygon,'0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359','0xc2132D05D31c914a87C6611C10748AEb04B58e8F'],
 optimism:[C.optimism,'0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85','0x01bFF41798a0BcF287b996046Ca68b395DbC1071'],
 avalanche:[C.avalanche,'0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E','0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7'],
 bsc:[C.bsc,'0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d','0x55d398326f99059fF775485246999027B3197955'],
 celo:[C.celo,'0xcebA9300f2b948710d2653dD7B07f33A8B32118C','0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e'],
 linea:[C.linea,'0x176211869cA2b568f2A7D4EE941E073a821EE1ff'],
 sonic:[C.sonic,'0x29219dd400f2Bf60E5a23d13Be72B486D4038894'],
 unichain:[C.unichain,'0x078D782b760474a361dDA0AF3839290b0EF57AD6','0x9151434b16b9763660705744891fA906F660EcC5'],
 worldchain:[C.worldchain,'0x79A02482A880bCe3F13E09da970dC34dB4cD24D1'],
 zksync:[C.zksync,'0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4'],
 ink:[C.ink,'0x2D270e6886d130D724215A266106e6832161EAEd','0x0200C29006150606B650577BBE7B6248F58470c1'],
 hyperevm:[C.hyperEvm??C.hyperliquid,'0xb88339CB7199b77E23DB6E890353E22632Ba630f','0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb'],
 monad:[C.monad,'0x754704Bc059F8C67012fEd69BC8A327a5aafb603','0xe7cd86e13AC4309349F30B3435a9d337750fC82D'],
 sei:[C.sei,'0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392','0x9151434b16b9763660705744891fA906F660EcC5'],
 cronos:[C.cronos,'0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D'],
 plasma:[C.plasma,'0x2d661C89D812261039AF9764eceaAee884f5F67F','0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb'],
 plume:[C.plumeMainnet??C.plume,'0x222365EF19F7947e5484218551B56bb3965Aa7aF'],
 xlayer:[C.xLayer,'0xB6CEceAB302E2E4948951eE7843FC24E92933061','0x779Ded0c9e1022225f8E0630b35a9b54bE713736'],
 morph:[C.morph,'0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B','0xe7cd86e13AC4309349F30B3435a9d337750fC82D'],
 codex:[C.codex,'0xd996633a415985DBd7D6D12f4A4343E31f5037cf'],
 injective:[C.injective,'0xa00C59fF5a080D2b954d0c75e46E22a0c371235a'],
 xdc:[C.xdc,'0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1'],
 mantle:[C.mantle,null,'0x779Ded0c9e1022225f8E0630b35a9b54bE713736'],
 baseSepolia:[C.baseSepolia,'0x036CbD53842c5426634e7929541eC2318f3dCF7e'],
 sepolia:[C.sepolia,'0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'],
 arbitrumSepolia:[C.arbitrumSepolia,'0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d'],
}
const abi=parseAbi(['function name() view returns (string)','function symbol() view returns (string)','function decimals() view returns (uint8)','function version() view returns (string)','function authorizationState(address,bytes32) view returns (bool)','function nonces(address) view returns (uint256)','function DOMAIN_SEPARATOR() view returns (bytes32)'])
const one=async([k,[chain,...toks]])=>{
  if(!chain) return console.log(k,'NO VIEM CHAIN')
  const c=createPublicClient({chain,transport:http(undefined,{timeout:15000,retryCount:2})})
  try{ const id=await c.getChainId(); const mc=chain.contracts?.multicall3?.address; const code=mc?await c.getCode({address:mc}):null
  const p2=await c.getCode({address:'0x000000000022D473030F116dDEE9F6B43aC78BA3'})
  console.log(`${k} id=${id}/${chain.id} ${chain.nativeCurrency.symbol}${chain.nativeCurrency.decimals} mc3=${!!(code&&code!='0x')} permit2=${!!(p2&&p2!='0x')} rpc=${chain.rpcUrls.default.http[0]}`)
  for(const a of toks.filter(Boolean)){ const r=async(f,args=[])=>{try{return await c.readContract({address:a,abi,functionName:f,args})}catch(e){return /reverted|returned no data|does not have/.test(e.message)?'-':'ERR'}}
   const [n,s,d,v,as,no]=await Promise.all([r('name'),r('symbol'),r('decimals'),r('version'),r('authorizationState',[zeroAddress,zeroHash]),r('nonces',[zeroAddress])])
   const ds=await r('DOMAIN_SEPARATOR'); let dom='?'; for(const nm of [n,'Tether USD','USDT0','USD Coin','USDC'])for(const vv of ['1','2'])if(ds!=='-'&&ds!=='ERR'&&domainSeparator({domain:{name:nm,version:vv,chainId:chain.id,verifyingContract:a}})===ds&&dom==='?')dom=nm+'/'+vv
   console.log(`${k}   ${a} dom=${dom} name=${JSON.stringify(n)} sym=${s} dec=${d} ver=${v} 3009=${as!=='-'&&as!=='ERR'?'yes':as} 2612=${no!=='-'&&no!=='ERR'?'yes':no}`)} }
  catch(e){console.log(k,'RPC FAIL',e.shortMessage||e.message)}
}
const only=process.argv[2]?.split(',');await Promise.all(Object.entries(L).filter(([k])=>!only||only.includes(k)).map(one));process.exit(0)
