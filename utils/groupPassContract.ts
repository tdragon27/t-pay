import { parseAbi, type Address } from 'viem';
import deployment from '../contracts/deployments/groupPassTestnet.json';

export const passContract = deployment.address as Address;
export const passAbi = parseAbi([
  'function refund(uint256 id,address payer,uint256 until,bytes proof)',
  'function refunded(uint256) view returns (bool)',
  'function invoices() view returns (address)',
  'function token() view returns (address)',
  'function fund(bytes32 group,address organizer,address merchant,uint256 cap,uint256 seats,uint256 ends,bytes signature)',
  'function spend(bytes32 group,uint256 ticket,bytes32 order,uint256 total,uint256 until,bytes signature)',
  'function withdraw(bytes32 group)',
  'function funds(bytes32) view returns(address sponsor,address merchant,address organizer,uint256 ends,uint256 cap,uint256 budget,uint256 spent,uint256 uses,bool closed)',
  'function verifier() view returns (address)',
]);
