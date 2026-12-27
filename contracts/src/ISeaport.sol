// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

struct SpentItem {
    uint8 itemType;
    address token;
    uint256 identifier;
    uint256 amount;
}

struct ReceivedItem {
    uint8 itemType;
    address token;
    uint256 identifier;
    uint256 amount;
    address payable recipient;
}

/// What Seaport 1.6 tells a zone about the order it is about to settle.
struct ZoneParameters {
    bytes32 orderHash;
    address fulfiller;
    address offerer;
    SpentItem[] offer;
    ReceivedItem[] consideration;
    bytes extraData;
    bytes32[] orderHashes;
    uint256 startTime;
    uint256 endTime;
    bytes32 zoneHash;
}

/// Seaport asks before it moves tokens and again after. Any other answer than the function's selector reverts the trade.
interface IZone {
    function authorizeOrder(ZoneParameters calldata order) external returns (bytes4);
    function validateOrder(ZoneParameters calldata order) external returns (bytes4);
}

interface ISeaportStatus {
    function getOrderStatus(bytes32 orderHash)
        external
        view
        returns (bool isValidated, bool isCancelled, uint256 totalFilled, uint256 totalSize);
}
