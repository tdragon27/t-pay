const { expect } = require('chai');
const { ethers } = require('hardhat');
const { loadFixture, time } = require('@nomicfoundation/hardhat-network-helpers');
describe('Sponsored Pass', function () {
  async function setup() {
    const [host, sponsor, shop, guest, other] = await ethers.getSigners();
    const verifier = ethers.Wallet.createRandom();
    const token = await ethers.deployContract('MockUSDC');
    const invoices = await ethers.deployContract('InvoiceManager', [token.target, host.address, 0]);
    const vault = await ethers.deployContract('SponsoredPass', [invoices.target, verifier.address]);
    const group = ethers.id('group');
    const order = ethers.id('coffee');
    const end = (await time.latest()) + 3600;
    const hash = (types, values) =>
      ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(types.split(','), values));
    const sign = (types, args) =>
      verifier.signMessage(
        ethers.getBytes(hash('uint256,address,bytes32', [31337, vault.target, hash(types, args)])),
      );
    for (let i = 0; i < 3; i++) await invoices.createInvoice(ethers.ZeroAddress, 1000000, end, 'Meetup', '');
    await token.mint(guest.address, 3000000);
    await token.connect(guest).approve(invoices.target, 3000000);
    for (let id = 1; id <= 3; id++) await invoices.connect(guest).payInvoice(id);
    const fundSig = await sign('string,bytes32,address,address,address,uint256,uint256,uint256', [
      'fund',
      group,
      sponsor.address,
      host.address,
      shop.address,
      2000000,
      3,
      end,
    ]);
    const spendSig = (id = 1, ref = order, total = 3000000) =>
      sign('string,bytes32,uint256,address,address,bytes32,uint256,uint256', [
        'spend',
        group,
        id,
        guest.address,
        shop.address,
        ref,
        total,
        end,
      ]);
    await token.mint(sponsor.address, 12000000);
    await token.connect(sponsor).approve(vault.target, 12000000);
    const fund = () =>
      vault.connect(sponsor).fund(group, host.address, shop.address, 2000000, 3, end, fundSig);
    await fund();
    return {
      host,
      sponsor,
      shop,
      guest,
      other,
      vault,
      group,
      order,
      token,
      end,
      spendSig,
      sign,
      fund,
      fundSig,
    };
  }
  it('settles a 3 USDC invoice with 2 sponsored and 1 from the guest, once only', async () => {
    const { vault, shop, guest, group, order, token, end, spendSig, fund } = await loadFixture(setup);
    await token.mint(guest.address, 1000000);
    await token.connect(guest).approve(vault.target, 1000000);
    await expect(vault.connect(guest).spend(group, 1, order, 3000000, end, await spendSig()))
      .to.emit(vault, 'Spent')
      .withArgs(group, 1, order, 3000000, 2000000);
    expect(await token.balanceOf(shop.address)).to.equal(3000000);
    expect(await token.balanceOf(guest.address)).to.equal(0);
    expect((await vault.funds(group)).spent).to.equal(2000000);
    await expect(
      vault.connect(guest).spend(group, 2, order, 3000000, end, await spendSig(2)),
    ).to.be.revertedWith('Already used');
    const next = ethers.id('tea');
    await expect(
      vault.connect(guest).spend(group, 1, next, 3000000, end, await spendSig(1, next)),
    ).to.be.revertedWith('Already used');
    await expect(fund()).to.be.revertedWith('Already funded');
  });
  it('reverts both legs on failure and rejects changed wallets, invoice, amount or shop', async () => {
    const { vault, host, guest, other, sponsor, shop, group, order, token, end, spendSig, fundSig } =
      await loadFixture(setup);
    const sig = await spendSig();
    await expect(vault.connect(guest).spend(group, 1, order, 3000000, end, sig)).to.be.reverted;
    expect(await vault.used(1)).to.equal(false);
    expect((await vault.orders(group, order)).ticket).to.equal(0);
    expect(await token.balanceOf(shop.address)).to.equal(0);
    for (const params of [
      [other, 1, order, 3000000],
      [guest, 2, order, 3000000],
      [guest, 1, order, 2000000],
      [guest, 1, ethers.id('x'), 3000000],
    ]) {
      await expect(vault.connect(params[0]).spend(group, ...params.slice(1), end, sig)).to.be.revertedWith(
        'Invalid proof',
      );
    }
    await expect(
      vault.connect(sponsor).fund(ethers.id('other'), host.address, other.address, 2000000, 3, end, fundSig),
    ).to.be.revertedWith('Invalid proof');
  });
  it('partial use charges only actual cost. Only sponsor can reclaim once, after expiry', async () => {
    const { vault, sponsor, guest, other, shop, group, order, token, end, spendSig } =
      await loadFixture(setup);
    await vault.connect(guest).spend(group, 1, order, 750000, end, await spendSig(1, order, 750000));
    expect(await token.balanceOf(shop.address)).to.equal(750000);
    await expect(vault.connect(sponsor).withdraw(group)).to.be.reverted;
    await time.increaseTo(end);
    await expect(vault.connect(other).withdraw(group)).to.be.reverted;
    await expect(vault.connect(sponsor).withdraw(group))
      .to.emit(vault, 'Returned')
      .withArgs(group, sponsor.address, 5250000);
    await expect(vault.connect(sponsor).withdraw(group)).to.be.reverted;
    await expect(
      vault.connect(guest).spend(group, 2, order, 3000000, end, await spendSig(2)),
    ).to.be.revertedWith('Window closed');
    expect(await token.balanceOf(vault.target)).to.equal(0);
  });
  it('rejects a refunded seat even with an issued authorization', async () => {
    const { vault, host, guest, group, order, end, token, spendSig, sign } = await loadFixture(setup);
    await token.approve(vault.target, 1000000);
    const proof = await sign('string,uint256,address,address,uint256,uint256', [
      'refund',
      1,
      host.address,
      guest.address,
      1000000,
      end,
    ]);
    await vault.refund(1, guest.address, end, proof);
    await expect(
      vault.connect(guest).spend(group, 1, order, 3000000, end, await spendSig()),
    ).to.be.revertedWith('Already used');
  });
});
