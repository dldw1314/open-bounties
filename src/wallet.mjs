import { studionet } from 'genlayer-js/chains';

export const studioChainId = `0x${studionet.id.toString(16)}`;

export function isStudioChain(chainId) {
  return Number(chainId) === studionet.id;
}

export function walletAddress(accounts) {
  const address = Array.isArray(accounts) ? accounts[0] : undefined;
  return /^0x[0-9a-f]{40}$/i.test(address ?? '') ? address : undefined;
}

export async function switchToStudio(provider) {
  const chainId = await provider.request({ method: 'eth_chainId' });
  if (isStudioChain(chainId)) return;
  const switchRequest = { method: 'wallet_switchEthereumChain', params: [{ chainId: studioChainId }] };
  try {
    await provider.request(switchRequest);
  } catch (error) {
    if (![error.code, error.data?.originalError?.code].some((code) => Number(code) === 4902)) throw error;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: studioChainId,
        chainName: 'GenLayer StudioNet',
        nativeCurrency: studionet.nativeCurrency,
        rpcUrls: [...studionet.rpcUrls.default.http],
        blockExplorerUrls: ['https://explorer-studio.genlayer.com'],
      }],
    });
    if (!isStudioChain(await provider.request({ method: 'eth_chainId' }))) await provider.request(switchRequest);
  }
}

export async function assertStudioSigner(provider, expectedAddress) {
  const [chainId, accounts] = await Promise.all([
    provider.request({ method: 'eth_chainId' }),
    provider.request({ method: 'eth_accounts' }),
  ]);
  if (!isStudioChain(chainId)) throw new Error('Switch your wallet to GenLayer StudioNet before submitting.');
  const connected = walletAddress(accounts);
  if (!connected || connected.toLowerCase() !== expectedAddress.toLowerCase()) {
    throw new Error('The active wallet account changed. Check your wallet and submit again.');
  }
}
