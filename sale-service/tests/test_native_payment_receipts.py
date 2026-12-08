from copy import deepcopy
from decimal import Decimal
import unittest

from native_payment_receipts import (
    MAINNET, MEMO_PROGRAM, SYSTEM_PROGRAM, PaymentIntent, Unverified, verify
)

MARK = "11" * 32
BTC_TX = "ab" * 32
ETH_TX = "0x" + BTC_TX
SOL_TX = "3" * 87
BLOCK = "cd" * 32
RECIPIENT = {"SOL": "2"*44, "BTC": "bc1p" + "q"*58, "ETH": "0x" + "e"*40}


def fixture(asset):
    order = PaymentIntent(asset, RECIPIENT[asset], 50_000_000, MARK, 20, 100)
    if asset == "SOL":
        transfer = {"programId": SYSTEM_PROGRAM, "parsed": {"type": "transfer", "info": {
            "source": "4"*44, "destination": order.recipient, "lamports": order.amount_minor}}}
        memo = {"programId": MEMO_PROGRAM, "parsed": "heritage:" + MARK}
        return order, SOL_TX, {"getGenesisHash": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", "getTransaction": {
            "meta": {"err": None}, "transaction": {"signatures": [SOL_TX], "message": {
                "accountKeys": [{"pubkey": "4"*44, "signer": True}], "instructions": [transfer, memo]}}}}
    if asset == "ETH":
        tx = dict(hash=ETH_TX, to=order.recipient, value=hex(order.amount_minor), input="0x"+MARK,
                  blockHash=BLOCK, blockNumber="0x10", **{"from": "0x" + "8"*40})
        receipt = dict(status="0x1", transactionHash=ETH_TX, to=order.recipient, blockHash=BLOCK, blockNumber="0x10")
        return order, ETH_TX, {"eth_chainId": "0x1", "eth_getCode": "0x", "eth_getTransactionByHash": tx,
                               "eth_getTransactionReceipt": receipt,
                               ("eth_getBlockByNumber","0x10"): {"hash": BLOCK, "transactions": [ETH_TX]},
                               ("eth_getBlockByNumber","finalized"): {"number": "0x11"}}
    return order, BTC_TX, {"getblockchaininfo": {"chain":"main"}, "getblockhash":BLOCK,
                           "getblockheader": {"height":50, "hash":BLOCK,"confirmations":6},
                           "getrawtransaction": {"vin":[{"txid":"bc"*32}],"blockhash":BLOCK, "txid":BTC_TX,
                             "confirmations":6,"vout":[
                            {"value":Decimal(".5"),"scriptPubKey":{"address":order.recipient}},
                            {"value":Decimal("0"),"scriptPubKey":{"type":"nulldata","hex":"6a20"+MARK}}]}}


def checker(data):
    def rpc(method, params):
        return data[(method, params[0])] if method == "eth_getBlockByNumber" else data[method]
    return rpc


class ReceiptTests(unittest.TestCase):
    def test_three_valid_receipts_are_bound_to_distinct_networks(self):
        for currency in RECIPIENT:
            intent, tx, data = fixture(currency)
            with self.subTest(currency=currency):
                self.assertEqual(verify(intent, tx, 40, checker(data)), currency.lower()+":mainnet:"+tx)

    def test_reject_relabelled_networks(self):
        samples = (("SOL","getGenesisHash","test"),("ETH","eth_chainId","0xaa36a7"),
                   ("BTC","getblockchaininfo",{"chain":"regtest"}))
        for currency, method, wrong in samples:
            intent, tx, data = fixture(currency)
            data[method] = wrong
            with self.subTest(currency=currency), self.assertRaisesRegex(Unverified, "network"):
                verify(intent, tx, 40, checker(data))

    def test_wrong_or_missing_invoice_marker(self):
        for currency in RECIPIENT:
            intent, tx, data = fixture(currency)
            if currency == "SOL":
                data["getTransaction"]["transaction"]["message"]["instructions"].pop()
            elif currency == "ETH":
                data["eth_getTransactionByHash"]["input"] = "0x"
            else:
                data["getrawtransaction"]["vout"].pop()
            with self.subTest(currency=currency), self.assertRaises(Unverified):
                verify(intent, tx, 40, checker(data))

    def test_wrong_amount_cannot_release(self):
        for currency in RECIPIENT:
            intent, tx, data = fixture(currency)
            other = PaymentIntent(currency,intent.recipient,1,MARK,20,100)
            with self.subTest(currency=currency), self.assertRaisesRegex(Unverified, "amount"):
                verify(other, tx, 40, checker(data))

    def test_late_or_missing_observation_is_rejected(self):
        intent, tx, data = fixture("ETH")
        for seen in (None,19,100):
            with self.subTest(seen=seen), self.assertRaisesRegex(Unverified,"quote window"):
                verify(intent, tx, seen, checker(data))

    def test_eth_pre_finality_and_noncanonical_block(self):
        intent, tx, data = fixture("ETH")
        early=deepcopy(data);early[("eth_getBlockByNumber","finalized")]["number"]="0xf"
        replaced=deepcopy(data);replaced[("eth_getBlockByNumber","0x10")]["hash"]="other"
        for wrong in (early,replaced):
            with self.assertRaisesRegex(Unverified,"finalized"):
                verify(intent, tx, 40, checker(wrong))

    def test_bitcoin_requires_six_confirmations_and_decimal(self):
        intent, tx, data = fixture("BTC")
        weak=deepcopy(data);weak["getblockheader"]["confirmations"]=1
        floats=deepcopy(data);floats["getrawtransaction"]["vout"][0]["value"]=.5
        with self.assertRaisesRegex(Unverified,"best chain"):
            verify(intent, tx,40,checker(weak))
        with self.assertRaisesRegex(Unverified,"Decimal"):
            verify(intent, tx,40,checker(floats))

    def test_sol_missing_finalized_data_fails(self):
        intent, tx, data = fixture("SOL")
        data["getTransaction"] = None
        with self.assertRaisesRegex(Unverified,"not final"):
            verify(intent,tx,40,checker(data))

    def test_eth_code_on_destination_rejected(self):
        intent,tx,data=fixture("ETH");data["eth_getCode"]="0x1234"
        with self.assertRaisesRegex(Unverified,"plain wallet"):
            verify(intent,tx,40,checker(data))

    def test_bitcoin_text_wallet_memo_encodes_same_exact_nonce(self):
        intent, tx, data = fixture("BTC")
        memo = data["getrawtransaction"]["vout"][1]["scriptPubKey"]
        memo["hex"] = "6a40" + MARK.encode("ascii").hex()
        self.assertTrue(verify(intent, tx, 40, checker(data)).startswith("btc:mainnet:"))
        memo["hex"] = "6a40" + ("f"*64).encode("ascii").hex()
        with self.assertRaisesRegex(Unverified, "invoice"):
            verify(intent, tx, 40, checker(data))
