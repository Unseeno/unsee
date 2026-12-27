// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Memory} from "@openzeppelin/contracts/utils/Memory.sol";
import {RLP} from "@openzeppelin/contracts/utils/RLP.sol";
import {TrieProof} from "@openzeppelin/contracts/utils/cryptography/TrieProof.sol";
import {ISeaportStatus, IZone, ZoneParameters} from "./ISeaport.sol";

/// When an order may trade. The user signs its hash, so it stays secret until the first trade shows it.
struct Condition {
    bytes32 poolId;
    /// Uniswap's square root price counts tokens per ETH, so a low one means an expensive token.
    uint160 sqrtPriceAtMost;
    uint160 sqrtPriceAtLeast;
    /// Prices up to this block don't count. It is the latest one when the user signs.
    uint64 afterBlock;
    /// An order that has to trade first, like the buy of a round trip. Zero if there is none.
    bytes32 afterOrder;
    /// Keeps others from guessing the condition out of its hash.
    bytes32 secret;
}

/// Shows what a pool's price was when a block ended.
struct PastPrice {
    uint256 blockNumber;
    bytes header;
    bytes[] accountProof;
    bytes[] storageProof;
}

/// Lets Seaport settle an order only after the pool has reached the price that its signer named.
///
/// The current price would prove nothing: whoever settles can move the pool and move it back in one transaction. So the
/// gate wants the price at the end of an earlier block, proven against that block's hash.
///
/// It holds no money, keeps no state, and nobody can change it or switch it off.
contract PriceGate is IZone {
    /// How long a reached price stays good, in blocks. A block on Ink takes a second.
    uint256 public constant MAX_AGE = 60;

    uint256 private constant STATE_ROOT_FIELD = 3;
    uint256 private constant STORAGE_ROOT_FIELD = 2;
    /// Where Uniswap's PoolManager keeps its pools.
    uint256 private constant POOLS_SLOT = 6;

    ISeaportStatus private immutable SEAPORT;
    address private immutable POOL_MANAGER;
    address public immutable OPERATOR;

    error NotTheOperator();
    error NotTheSignedCondition();
    error OtherOrderComesFirst();
    error PriceTooOld();
    error WrongHeader();
    error PriceNotReached(uint160 sqrtPrice);

    constructor(ISeaportStatus seaport, address poolManager, address operator) {
        SEAPORT = seaport;
        POOL_MANAGER = poolManager;
        OPERATOR = operator;
    }

    function authorizeOrder(ZoneParameters calldata order) external view returns (bytes4) {
        if (order.fulfiller != OPERATOR) revert NotTheOperator();
        (Condition memory condition, PastPrice memory past) = abi.decode(order.extraData, (Condition, PastPrice));
        if (keccak256(abi.encode(condition)) != order.zoneHash) revert NotTheSignedCondition();
        if (condition.afterOrder != 0 && !_hasTraded(condition.afterOrder)) revert OtherOrderComesFirst();
        if (past.blockNumber <= condition.afterBlock || past.blockNumber + MAX_AGE < block.number) revert PriceTooOld();

        uint160 sqrtPrice = _sqrtPriceAt(past, condition.poolId);
        if (sqrtPrice > condition.sqrtPriceAtMost && sqrtPrice < condition.sqrtPriceAtLeast) revert PriceNotReached(sqrtPrice);
        return IZone.authorizeOrder.selector;
    }

    /// Seaport itself makes sure that the signer gets the signed amount.
    function validateOrder(ZoneParameters calldata) external pure returns (bytes4) {
        return IZone.validateOrder.selector;
    }

    function _hasTraded(bytes32 orderHash) private view returns (bool) {
        (,, uint256 totalFilled,) = SEAPORT.getOrderStatus(orderHash);
        return totalFilled > 0;
    }

    /// Walks from the block's hash to the pool's storage. A wrong step anywhere reverts.
    function _sqrtPriceAt(PastPrice memory past, bytes32 poolId) private view returns (uint160) {
        if (keccak256(past.header) != blockhash(past.blockNumber)) revert WrongHeader();
        bytes32 stateRoot = _field(past.header, STATE_ROOT_FIELD);
        bytes memory account = TrieProof.traverse(stateRoot, _path(keccak256(abi.encodePacked(POOL_MANAGER))), past.accountProof);
        bytes32 slot = keccak256(abi.encode(poolId, POOLS_SLOT));
        bytes memory word = TrieProof.traverse(_field(account, STORAGE_ROOT_FIELD), _path(keccak256(abi.encode(slot))), past.storageProof);
        return uint160(RLP.decodeUint256(word));
    }

    function _field(bytes memory list, uint256 index) private pure returns (bytes32) {
        Memory.Slice[] memory fields = RLP.decodeList(list);
        return RLP.readBytes32(fields[index]);
    }

    function _path(bytes32 key) private pure returns (bytes memory) {
        return abi.encodePacked(key);
    }
}
