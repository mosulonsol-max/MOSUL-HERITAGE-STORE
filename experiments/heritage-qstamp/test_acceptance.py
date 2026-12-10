import unittest
from acceptance import BoundOrder, NATIVE_NETWORKS, independently_verify
from native_payment_receipts import Unverified
from test_native_payment_receipts import checker, fixture


def case(asset):
    payout, tx, source = fixture(asset)
    order = BoundOrder("a" * 24, payout)
    return order, {
        "environment": "production", "event": "wallet-payout-finalized",
        "order_id": order.order_id, "asset": asset, "network": NATIVE_NETWORKS[asset],
        "recipient": payout.recipient, "net_minor": str(payout.amount_minor),
        "invoice_marker": payout.invoice_marker, "txid": tx,
    }, source


class GatewayContractTests(unittest.TestCase):
    def test_each_native_network_requires_exact_payout(self):
        for asset in NATIVE_NETWORKS:
            order, data, source = case(asset)
            with self.subTest(asset=asset):
                self.assertEqual(independently_verify(order, data, server_first_seen_at=40,
                    rpc=checker(source)), asset.lower()+":mainnet:"+data["txid"])

    def test_sandbox_or_incorrect_order_metadata_cannot_query_or_unlock(self):
        reject = (("environment","sandbox"),("event","buyer-paid"),
                  ("order_id","b"*24),("asset","USDC"),("network","solana-devnet"),
                  ("recipient","somewhere else"),("net_minor",50000000),("invoice_marker","x"*64))
        for key, wrong in reject:
            order, data, _ = case("SOL")
            data[key] = wrong
            def never(*_): self.fail("mismatched event queried chain")
            with self.subTest(key=key), self.assertRaises(Unverified):
                independently_verify(order,data,server_first_seen_at=40,rpc=never)

    def test_forged_finalized_claim_cannot_replace_chain_evidence(self):
        order, data, source = case("ETH")
        source["eth_getTransactionReceipt"]["status"] = "0x0"
        with self.assertRaises(Unverified):
            independently_verify(order,data,server_first_seen_at=40,rpc=checker(source))

    def test_provider_observation_timestamp_does_not_override_server(self):
        order, data, source = case("BTC")
        data["observed_at"] = 40
        with self.assertRaises(Unverified):
            independently_verify(order,data,server_first_seen_at=110,rpc=checker(source))
