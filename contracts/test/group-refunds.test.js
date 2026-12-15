const { expect } = require('chai');
const { ethers } = require('hardhat');

describe('Group Pass refunds', function () {
  it('only returns one paid ticket to the receipt payer from organizer funds', async () => {
    const [owner, payer, other, service] = await ethers.getSigners();
    const token = await ethers.deployContract('MockUSDC');
    const invoices = await ethers.deployContract('InvoiceManager', [token.target, owner.address, 0]);
    const refunds = await ethers.deployContract('GroupRefunds', [invoices.target, service.address]);
    const time = (await ethers.provider.getBlock('latest')).timestamp + 300;
    await invoices.createInvoice(ethers.ZeroAddress, 4000000, time, 'Event', '');
    await token.mint(payer.address, 4000000);
    await token.connect(payer).approve(invoices.target, 4000000);
    await invoices.connect(payer).payInvoice(1);
    const hash = (types, values) => ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(types, values));
    const action = hash(
      ['string', 'uint256', 'address', 'address', 'uint256', 'uint256'],
      ['refund', 1, owner.address, payer.address, 4000000, time],
    );
    const sig = await service.signMessage(
      ethers.getBytes(hash(['uint256', 'address', 'bytes32'], [31337, refunds.target, action])),
    );
    await token.approve(refunds.target, 4000000);
    await expect(refunds.connect(other).refund(1, payer.address, time, sig)).to.be.reverted;
    await expect(refunds.refund(1, other.address, time, sig)).to.be.reverted;
    await expect(refunds.refund(1, payer.address, time, sig)).to.emit(refunds, 'PassRefunded');
    expect(await token.balanceOf(payer.address)).to.equal(4000000);
    await expect(refunds.refund(1, payer.address, time, sig)).to.be.revertedWith('Unavailable');
  });
});
