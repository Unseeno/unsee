// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Condition, PastPrice, PriceGate} from "../src/PriceGate.sol";
import {ISeaportStatus} from "../src/ISeaport.sol";

struct OfferItem {
    uint8 itemType;
    address token;
    uint256 identifierOrCriteria;
    uint256 startAmount;
    uint256 endAmount;
}

struct ConsiderationItem {
    uint8 itemType;
    address token;
    uint256 identifierOrCriteria;
    uint256 startAmount;
    uint256 endAmount;
    address payable recipient;
}

struct OrderParameters {
    address offerer;
    address zone;
    OfferItem[] offer;
    ConsiderationItem[] consideration;
    uint8 orderType;
    uint256 startTime;
    uint256 endTime;
    bytes32 zoneHash;
    uint256 salt;
    bytes32 conduitKey;
    uint256 totalOriginalConsiderationItems;
}

struct OrderComponents {
    address offerer;
    address zone;
    OfferItem[] offer;
    ConsiderationItem[] consideration;
    uint8 orderType;
    uint256 startTime;
    uint256 endTime;
    bytes32 zoneHash;
    uint256 salt;
    bytes32 conduitKey;
    uint256 counter;
}

struct AdvancedOrder {
    OrderParameters parameters;
    uint120 numerator;
    uint120 denominator;
    bytes signature;
    bytes extraData;
}

struct CriteriaResolver {
    uint256 orderIndex;
    uint8 side;
    uint256 index;
    uint256 identifier;
    bytes32[] criteriaProof;
}

interface ISeaport is ISeaportStatus {
    function fulfillAdvancedOrder(AdvancedOrder calldata, CriteriaResolver[] calldata, bytes32, address) external payable returns (bool);
    function getOrderHash(OrderComponents calldata) external view returns (bytes32);
    function information() external view returns (string memory, bytes32 domainSeparator, address);
    function cancel(OrderComponents[] calldata) external returns (bool);
}

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// Runs the gate inside the real Seaport on a copy of Ink, with a real proof of HKT's price.
contract PriceGateTest is Test {
    ISeaport constant SEAPORT = ISeaport(0x0000000000000068F116a894984e2DB1123eB395);
    address constant POOL_MANAGER = 0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32;
    IERC20 constant WETH = IERC20(0x4200000000000000000000000000000000000006);
    IERC20 constant HKT = IERC20(0xcf010BA185Fd6ee6027b141e2C32614D673f8258);
    uint8 constant ERC20 = 1;
    uint8 constant PARTIAL_RESTRICTED = 3;

    PriceGate gate;
    PastPrice past;
    bytes32 poolId;
    uint160 price;
    address operator = makeAddr("operator");
    address user;
    uint256 userKey;
    uint256 nextSalt;

    function setUp() public {
        string memory json = vm.readFile("test/fixtures/hkt-price.json");
        past.blockNumber = vm.parseJsonUint(json, ".blockNumber");
        past.header = vm.parseJsonBytes(json, ".header");
        past.accountProof = vm.parseJsonBytesArray(json, ".accountProof");
        past.storageProof = vm.parseJsonBytesArray(json, ".storageProof");
        poolId = vm.parseJsonBytes32(json, ".poolId");
        price = uint160(uint256(vm.parseJsonBytes32(json, ".sqrtPrice")));

        vm.createSelectFork("https://rpc-gel.inkonchain.com", past.blockNumber + 3);
        gate = new PriceGate(SEAPORT, POOL_MANAGER, operator);
        (user, userKey) = makeAddrAndKey("user");
        deal(address(WETH), user, 10 ether);
        deal(address(HKT), operator, 1_000 ether);
        vm.prank(user);
        WETH.approve(address(SEAPORT), type(uint256).max);
        vm.prank(operator);
        HKT.approve(address(SEAPORT), type(uint256).max);
    }

    function test_trades_once_the_price_was_reached_from_either_side() public {
        settle(sign(atMost(price)));
        settle(sign(atLeast(price)));
        assertEq(HKT.balanceOf(user), 200 ether);
        assertEq(WETH.balanceOf(operator), 2 ether);
    }

    function test_refuses_a_price_that_was_not_reached() public {
        settleFails(sign(atMost(price - 1)), abi.encodeWithSelector(PriceGate.PriceNotReached.selector, price));
        settleFails(sign(atLeast(price + 1)), abi.encodeWithSelector(PriceGate.PriceNotReached.selector, price));
    }

    /// The operator could push the pool and push it back within its own transaction.
    function test_the_current_price_does_not_count() public {
        AdvancedOrder memory order = sign(atMost(price / 2));
        vm.store(POOL_MANAGER, keccak256(abi.encode(poolId, 6)), bytes32(uint256(price / 4)));
        settleFails(order, abi.encodeWithSelector(PriceGate.PriceNotReached.selector, price));
    }

    function test_refuses_another_condition_than_the_signed_one() public {
        AdvancedOrder memory order = sign(atMost(price / 2));
        order.extraData = abi.encode(atMost(price), past);
        settleFails(order, abi.encodeWithSelector(PriceGate.NotTheSignedCondition.selector));
    }

    function test_only_the_operator_settles() public {
        AdvancedOrder memory order = sign(atMost(price));
        address stranger = makeAddr("stranger");
        deal(address(HKT), stranger, 100 ether);
        vm.startPrank(stranger);
        HKT.approve(address(SEAPORT), type(uint256).max);
        vm.expectRevert(PriceGate.NotTheOperator.selector);
        SEAPORT.fulfillAdvancedOrder(order, new CriteriaResolver[](0), 0, stranger);
    }

    function test_a_reached_price_goes_stale() public {
        vm.roll(past.blockNumber + 61);
        settleFails(sign(atMost(price)), abi.encodeWithSelector(PriceGate.PriceTooOld.selector));
        vm.roll(past.blockNumber + 60);
        settle(sign(atMost(price)));
    }

    function test_a_price_from_before_the_signature_does_not_count() public {
        Condition memory condition = atMost(price);
        condition.afterBlock = uint64(past.blockNumber);
        settleFails(sign(condition), abi.encodeWithSelector(PriceGate.PriceTooOld.selector));
        condition.afterBlock -= 1;
        settle(sign(condition));
    }

    function test_refuses_a_forged_proof() public {
        AdvancedOrder memory order = sign(atMost(price));
        PastPrice memory forged = past;
        forged.header[200] ^= 0x01;
        order.extraData = abi.encode(atMost(price), forged);
        settleFails(order, abi.encodeWithSelector(PriceGate.WrongHeader.selector));

        forged = past;
        bytes memory leaf = forged.storageProof[forged.storageProof.length - 1];
        leaf[leaf.length - 1] ^= 0x01;
        order.extraData = abi.encode(atMost(price), forged);
        settleFails(order, "");

        forged = past;
        forged.accountProof[2][40] ^= 0x01;
        order.extraData = abi.encode(atMost(price), forged);
        settleFails(order, "");
    }

    function test_refuses_the_price_of_another_pool() public {
        Condition memory condition = atMost(type(uint160).max);
        condition.poolId = keccak256("another pool");
        settleFails(sign(condition), "");
    }

    function test_the_sale_of_a_round_trip_waits_for_its_buy() public {
        AdvancedOrder memory buy = sign(atMost(price));
        Condition memory condition = atMost(price);
        condition.afterOrder = hashOf(buy.parameters);
        AdvancedOrder memory sale = sign(condition);
        settleFails(sale, abi.encodeWithSelector(PriceGate.OtherOrderComesFirst.selector));
        settle(buy);
        settle(sale);
    }

    function test_trades_in_parts_and_stops_when_cancelled() public {
        AdvancedOrder memory order = sign(atMost(price));
        (order.numerator, order.denominator) = (1, 4);
        settle(order);
        settle(order);
        assertEq(HKT.balanceOf(user), 50 ether);
        OrderComponents[] memory orders = new OrderComponents[](1);
        orders[0] = componentsOf(order.parameters);
        vm.prank(user);
        SEAPORT.cancel(orders);
        settleFails(order, "");
    }

    /// Prints what the proof costs next to the same trade under the operator's wallet as its zone.
    function test_cost() public {
        AdvancedOrder memory plain = sign(atMost(price));
        plain.parameters.zone = operator;
        plain.signature = signatureOf(plain.parameters);
        plain.extraData = "";
        AdvancedOrder memory gated = sign(atMost(price));
        settle(plain); // Warms the accounts up for both.
        plain.parameters.salt = ++nextSalt;
        plain.signature = signatureOf(plain.parameters);
        uint256 before = gasleft();
        settle(plain);
        uint256 plainGas = before - gasleft();
        before = gasleft();
        settle(gated);
        emit log_named_uint("gas without the gate", plainGas);
        emit log_named_uint("gas with the gate", before - gasleft());
        emit log_named_uint("bytes that the gate adds", gated.extraData.length);
        emit log_named_bytes("extraData", gated.extraData);
    }

    function atMost(uint160 sqrtPrice) private view returns (Condition memory) {
        return Condition(poolId, sqrtPrice, type(uint160).max, uint64(past.blockNumber - 1), 0, keccak256("secret"));
    }

    function atLeast(uint160 sqrtPrice) private view returns (Condition memory) {
        return Condition(poolId, 0, sqrtPrice, uint64(past.blockNumber - 1), 0, keccak256("secret"));
    }

    function settle(AdvancedOrder memory order) private {
        vm.prank(operator);
        SEAPORT.fulfillAdvancedOrder(order, new CriteriaResolver[](0), 0, operator);
    }

    function settleFails(AdvancedOrder memory order, bytes memory reason) private {
        vm.prank(operator);
        if (reason.length > 0) vm.expectRevert(reason);
        else vm.expectRevert();
        SEAPORT.fulfillAdvancedOrder(order, new CriteriaResolver[](0), 0, operator);
    }

    /// One WETH of the user for a hundred HKT.
    function sign(Condition memory condition) private returns (AdvancedOrder memory order) {
        OrderParameters memory parameters = order.parameters;
        parameters.offerer = user;
        parameters.zone = address(gate);
        parameters.offer = new OfferItem[](1);
        parameters.offer[0] = OfferItem(ERC20, address(WETH), 0, 1 ether, 1 ether);
        parameters.consideration = new ConsiderationItem[](1);
        parameters.consideration[0] = ConsiderationItem(ERC20, address(HKT), 0, 100 ether, 100 ether, payable(user));
        parameters.orderType = PARTIAL_RESTRICTED;
        parameters.endTime = block.timestamp + 1 days;
        parameters.zoneHash = keccak256(abi.encode(condition));
        parameters.salt = ++nextSalt;
        parameters.totalOriginalConsiderationItems = 1;
        (order.numerator, order.denominator) = (1, 1);
        order.signature = signatureOf(parameters);
        order.extraData = abi.encode(condition, past);
    }

    function signatureOf(OrderParameters memory parameters) private view returns (bytes memory) {
        (, bytes32 domain,) = SEAPORT.information();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(userKey, keccak256(abi.encodePacked("\x19\x01", domain, hashOf(parameters))));
        return abi.encodePacked(r, s, v);
    }

    function hashOf(OrderParameters memory parameters) private view returns (bytes32) {
        return SEAPORT.getOrderHash(componentsOf(parameters));
    }

    function componentsOf(OrderParameters memory p) private pure returns (OrderComponents memory) {
        return OrderComponents(p.offerer, p.zone, p.offer, p.consideration, p.orderType, p.startTime, p.endTime, p.zoneHash, p.salt, p.conduitKey, 0);
    }
}
