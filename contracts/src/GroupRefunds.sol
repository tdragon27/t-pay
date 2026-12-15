// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {InvoiceManager} from "./InvoiceManager.sol";

contract GroupRefunds is ReentrancyGuard {
    using SafeERC20 for IERC20;
    InvoiceManager public immutable invoices;
    IERC20 public immutable token;
    address public immutable verifier;
    mapping(uint256 => bool) public refunded;
    mapping(uint256 => bool) public used;

    event PassRefunded(uint256 indexed invoice, address indexed organizer, address indexed payer, uint256 amount);

    constructor(InvoiceManager manager, address service) {
        require(service != address(0), "Verifier required");
        invoices = manager;
        token = manager.usdc();
        verifier = service;
    }

    function _verify(bytes32 action, bytes memory signature) internal view {
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), action));
        require(ECDSA.recover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)), signature) == verifier, "Invalid proof");
    }

    // Open invoices expose the payer in InvoicePaid only. The service verifies
    // that receipt and locks admission until this authorization expires.
    function refund(uint256 id, address payer, uint256 until, bytes calldata proof) external nonReentrant {
        require(!used[id] && !refunded[id] && block.timestamp < until && payer != address(0), "Unavailable");
        InvoiceManager.Invoice memory ticket = invoices.getInvoice(id);
        require(ticket.creator == msg.sender && ticket.status == InvoiceManager.InvoiceStatus.Paid, "Not your paid ticket");
        _verify(keccak256(abi.encode("refund", id, msg.sender, payer, ticket.amountUsdc, until)), proof);
        refunded[id] = true;
        token.safeTransferFrom(msg.sender, payer, ticket.amountUsdc);
        emit PassRefunded(id, msg.sender, payer, ticket.amountUsdc);
    }
}
