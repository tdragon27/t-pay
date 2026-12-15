// One Arc Testnet deployment. No vault funding, approval or mainnet path.
const { ethers } = require('ethers');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const manifest = require('../deployments/groupPassTestnet.json');
const artifact = require('../artifacts/src/SponsoredPass.sol/SponsoredPass.json');
const manager = '0x4F558D1BE50c32e599527b18c459353707E04707';
const token = '0x3600000000000000000000000000000000000000';
const dir = path.join(process.env.LOCALAPPDATA || os.homedir(), 'TPay-Testnet');
const keyfile = path.join(dir, 'group-verifier.key');
const pending = path.join(dir, 'contract-deploy.json');
const provider = new ethers.JsonRpcProvider('https://rpc.testnet.arc.io');
async function main() {
  if (manifest.address || (await provider.getNetwork()).chainId !== 5042002n)
    throw Error('Already deployed or wrong chain');
  const invoice = new ethers.Contract(manager, ['function usdc() view returns(address)'], provider);
  if ((await invoice.usdc()) !== token) throw Error('Bad invoice manager');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(keyfile))
    fs.writeFileSync(keyfile, ethers.Wallet.createRandom().privateKey, { mode: 0o600, flag: 'wx' });
  const verifier = ethers.computeAddress(fs.readFileSync(keyfile, 'utf8').trim());
  if (!fs.existsSync(pending)) {
    const { DEPLOYER_PRIVATE_KEY } = require('dotenv').parse(
      fs.readFileSync(path.join(__dirname, '../.env')),
    );
    const owner = new ethers.Wallet(DEPLOYER_PRIVATE_KEY, provider);
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, owner);
    const tx = await factory.getDeployTransaction(manager, verifier);
    const gasLimit = ((await provider.estimateGas({ ...tx, from: owner.address })) * 125n) / 100n;
    const { maxFeePerGas, maxPriorityFeePerGas } = await provider.getFeeData();
    if (
      !maxFeePerGas ||
      maxPriorityFeePerGas === null ||
      gasLimit * maxFeePerGas > 10n ** 18n ||
      (await provider.getBalance(owner.address)) < gasLimit * maxFeePerGas
    )
      throw Error('Fee cap');
    console.log('Testnet fee ceiling USDC:', ethers.formatEther(gasLimit * maxFeePerGas));
    if (process.argv[2] !== '--broadcast-testnet') return;
    const nonce = await provider.getTransactionCount(owner.address, 'pending');
    const signed = await owner.signTransaction({
      ...tx,
      value: 0n,
      chainId: 5042002,
      nonce,
      gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas,
      type: 2,
    });
    const hash = ethers.keccak256(signed);
    fs.writeFileSync(
      pending,
      JSON.stringify({ hash, verifier, address: ethers.getCreateAddress({ from: owner.address, nonce }) }),
      { flag: 'wx' },
    );
    await provider.broadcastTransaction(signed);
  }
  const info = JSON.parse(fs.readFileSync(pending, 'utf8'));
  console.log('Deployment hash:', info.hash);
  const receipt = await provider.waitForTransaction(info.hash, 1, 65000);
  if (
    !receipt ||
    receipt.status !== 1 ||
    receipt.contractAddress !== info.address ||
    receipt.fee > 10n ** 18n
  )
    throw Error('Verify deployment');
  const vault = new ethers.Contract(info.address, artifact.abi, provider);
  if (
    (await vault.invoices()).toLowerCase() !== manager.toLowerCase() ||
    (await vault.verifier()) !== verifier ||
    (await vault.token()) !== token
  )
    throw Error('Deployment mismatch');
  console.log(
    JSON.stringify({
      ...info,
      chainId: 5042002,
      block: receipt.blockNumber,
      gasPaidUsdc: ethers.formatEther(receipt.fee),
    }),
  );
}
main()
  .catch((e) => {
    console.error('Deployment stopped:', e.code || 'check configuration');
    process.exitCode = 1;
  })
  .finally(() => provider.destroy());
