import { parseAbi, parseAbiItem } from 'viem'

export const wethAbi = parseAbi(['function deposit() payable', 'function withdraw(uint256 amount)'])

export const batchAccountAbi = parseAbi([
  'struct Call { address target; uint256 value; bytes data; }',
  'function executeBatch(Call[] calls)',
  'error ExecuteError(uint256 index, bytes reason)',
])

/** Failures of the Universal Router that say why an order has to wait. */
export const routerErrorsAbi = parseAbi([
  'error ExecutionFailed(uint256 commandIndex, bytes message)',
  'error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)',
  'error InsufficientETH()',
  'error InsufficientToken()',
  'error TransactionDeadlinePassed()',
])

export const swapEvent = parseAbiItem(
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
)

export const poolManagerAbi = parseAbi([
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
  'function extsload(bytes32 slot) view returns (bytes32)',
])
