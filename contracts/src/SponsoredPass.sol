// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {InvoiceManager} from "./InvoiceManager.sol";
import {GroupRefunds} from "./GroupRefunds.sol";

/// @notice Testnet. A trusted door service attests group membership and admission.
/// The organizer, sponsor, guest and store can be different wallets.
contract SponsoredPass is GroupRefunds {
    using SafeERC20 for IERC20;

    struct Fund {
        address sponsor;
        address merchant;
        address organizer;
        uint256 ends;
        uint256 cap;
        uint256 budget;
        uint256 spent;
        uint256 uses;
        bool closed;
    }
    struct Payment { uint256 ticket; uint256 total; uint256 benefit; }
    mapping(bytes32 => Fund) public funds;
    mapping(bytes32 => mapping(bytes32 => Payment)) public orders;

    event Funded(bytes32 indexed group, address indexed sponsor, address indexed merchant, uint256 amount);
    event Spent(bytes32 indexed group, uint256 indexed ticket, bytes32 indexed order, uint256 total, uint256 benefit);
    event Returned(bytes32 indexed group, address indexed sponsor, uint256 remainder);

    constructor(InvoiceManager manager, address service) GroupRefunds(manager, service) {}

    function fund(bytes32 group, address organizer, address merchant, uint256 cap, uint256 seats,
                  uint256 ends, bytes calldata signature) external nonReentrant {
        require(funds[group].sponsor == address(0) && group != bytes32(0), "Already funded");
        require(merchant != address(0) && merchant != address(this) && organizer != address(0), "Invalid venue");
        require(seats >= 2 && seats <= 50 && cap > 0 && cap * seats <= 1000e6, "Budget limit");
        require(ends > block.timestamp && ends <= block.timestamp + 7 days, "Invalid window");
        _verify(keccak256(abi.encode("fund", group, msg.sender, organizer, merchant, cap, seats, ends)), signature);
        uint256 amount = cap * seats;
        funds[group] = Fund(msg.sender, merchant, organizer, ends, cap, amount, 0, 0, false);
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Funded(group, msg.sender, merchant, amount);
    }

    function spend(bytes32 group, uint256 ticket, bytes32 order, uint256 total,
                   uint256 until, bytes calldata signature) external nonReentrant {
        Fund storage f = funds[group];
        require(block.timestamp < f.ends && block.timestamp < until && !f.closed, "Window closed");
        require(!used[ticket] && !refunded[ticket] && orders[group][order].ticket == 0, "Already used");
        require(total > 0 && total <= 1000e6 && order != bytes32(0) && ticket != 0, "Invalid order");
        require(msg.sender != f.merchant, "Cannot pay yourself");
        InvoiceManager.Invoice memory pass = invoices.getInvoice(ticket);
        require(pass.creator == f.organizer && pass.status == InvoiceManager.InvoiceStatus.Paid, "Invalid ticket");
        _verify(keccak256(abi.encode("spend", group, ticket, msg.sender, f.merchant, order, total, until)), signature);
        uint256 benefit = total > f.cap ? f.cap : total;
        require(f.spent + benefit <= f.budget, "Insufficient funds");
        used[ticket] = true;
        orders[group][order] = Payment(ticket, total, benefit);
        f.spent += benefit;
        ++f.uses;
        if (total > benefit) token.safeTransferFrom(msg.sender, f.merchant, total - benefit);
        token.safeTransfer(f.merchant, benefit);
        emit Spent(group, ticket, order, total, benefit);
    }

    function withdraw(bytes32 group) external nonReentrant {
        Fund storage f = funds[group];
        require(msg.sender == f.sponsor && !f.closed && block.timestamp >= f.ends, "Withdrawal unavailable");
        f.closed = true;
        uint256 balance = f.budget - f.spent;
        if (balance != 0) token.safeTransfer(msg.sender, balance);
        emit Returned(group, msg.sender, balance);
    }
}
