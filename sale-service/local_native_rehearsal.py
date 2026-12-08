"""Actual native transfers on PRIVATE local chain implementations; no mainnet keys or RPC.

Optional: solders (LiteSVM), eth-tester[py-evm], and Bitcoin Core binaries.
There is no HTTP listening on a public interface and no merchant destination.
"""
import argparse
from decimal import Decimal
from io import BytesIO
import json
from pathlib import Path
import socket
import subprocess
import tempfile
from zipfile import ZipFile

from heritage_rehearsal import Rehearsal


def sol_transfer(amount):
    from solders.keypair import Keypair
    from solders.litesvm import LiteSVM
    from solders.message import Message
    from solders.system_program import TransferParams, transfer
    from solders.transaction import Transaction
    vm = LiteSVM()
    buyer, merchant = Keypair(), Keypair()
    vm.airdrop(buyer.pubkey(), amount + 10_000_000)
    before = vm.get_balance(merchant.pubkey()) or 0
    instruction = transfer(TransferParams(from_pubkey=buyer.pubkey(),
                                          to_pubkey=merchant.pubkey(), lamports=amount))
    blockhash = vm.latest_blockhash()
    message = Message.new_with_blockhash([instruction], buyer.pubkey(), blockhash)
    tx = Transaction([buyer], message, blockhash)
    result = vm.send_transaction(tx)
    from solders.transaction_metadata import FailedTransactionMetadata
    if isinstance(result, FailedTransactionMetadata) or vm.get_balance(merchant.pubkey())-before != amount:
        raise RuntimeError("SOL did not settle exactly on local LiteSVM")
    return "sol-local:" + str(tx.signatures[0])


def eth_transfer(amount):
    from eth_tester import EthereumTester, PyEVMBackend
    chain = EthereumTester(backend=PyEVMBackend())
    buyer, merchant = chain.get_accounts()[:2]
    before = chain.get_balance(merchant)
    tx = chain.send_transaction({"from": buyer, "to": merchant, "value": amount, "gas": 21000})
    chain.mine_blocks(3)
    receipt = chain.get_transaction_receipt(tx)
    detail = chain.get_transaction_by_hash(tx)
    if (receipt["status"] != 1 or chain.get_balance(merchant)-before != amount
            or receipt["to"].lower() != merchant.lower() or detail["value"] != amount
            or chain.get_block_by_number("latest")["number"]-receipt["block_number"] < 3):
        raise RuntimeError("ETH did not settle exactly on local EVM")
    return "eth-local:" + tx


def btc_transfer(amount, binaries):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        rpc_port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory() as folder:
        base = ["-regtest", f"-datadir={folder}", f"-rpcport={rpc_port}"]
        daemon = subprocess.Popen([str(binaries/"bitcoind"), *base, "-networkactive=0",
            "-listen=0", "-dnsseed=0", "-fallbackfee=0.0002", "-rpcbind=127.0.0.1",
            "-rpcallowip=127.0.0.1", "-printtoconsole=0"], stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL)
        def cmd(*args, wallet=None, wait=False):
            opts = ["-rpcwait", "-rpcwaittimeout=20"] if wait else []
            if wallet:
                opts.append("-rpcwallet="+wallet)
            return subprocess.check_output([str(binaries/"bitcoin-cli"), *base, *opts, *args],
                                           text=True, timeout=25, stderr=subprocess.PIPE).strip()
        try:
            if json.loads(cmd("getblockchaininfo", wait=True))["chain"] != "regtest":
                raise RuntimeError("Bitcoin is not isolated regtest")
            cmd("createwallet", "buyer")
            cmd("createwallet", "merchant")
            source = cmd("getnewaddress", wallet="buyer")
            receiver = cmd("getnewaddress", wallet="merchant")
            cmd("generatetoaddress", "101", source)
            btc = format(Decimal(amount).scaleb(-8), "f")
            tx = cmd("sendtoaddress", receiver, btc, wallet="buyer")
            cmd("generatetoaddress", "6", source)
            details = json.loads(cmd("gettransaction", tx, wallet="merchant"), parse_float=Decimal)
            observed = sum(x["amount"] for x in details["details"]
                           if x["category"] == "receive" and x["address"] == receiver)
            if details["confirmations"] < 6 or observed != Decimal(btc):
                raise RuntimeError("BTC did not settle exactly to the regtest merchant")
            return "btc-regtest:" + tx
        finally:
            try:
                cmd("stop")
                daemon.wait(timeout=10)
            except (OSError, subprocess.SubprocessError):
                daemon.kill()
                daemon.wait()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bitcoin-bin", required=True, type=Path)
    args = parser.parse_args()
    results = []
    def test_chain(q):
        methods = {"SOL": sol_transfer, "ETH": eth_transfer,
                   "BTC": lambda amount: btc_transfer(amount, args.bitcoin_bin.resolve())}
        payment = methods[q["asset"]](int(q["amount_minor"]))
        results.append({"asset": q["asset"], "local_receipt": payment})
        return payment
    lab = Rehearsal(test_chain=test_chain)
    owner = None
    for currency in ("SOL", "BTC", "ETH"):
        first = owner is None
        invoice = lab.create(asset=currency, alias="MuseumGuest" if first else None,
                             public_consent=first, seller_owner_token=owner)
        receipt = lab.settle(invoice["invoice_id"], invoice["demo_access"])
        package = lab.download(receipt["demo_download"].rsplit("/", 1)[1])
        if b"HERITAGE TEST ONLY" not in ZipFile(BytesIO(package)).read("README.txt"):
            raise AssertionError("downloaded package did not match fixture")
        owner = receipt["demo_owner_token"]
        results[-1]["asset_amount"] = invoice["quote"]["amount"]
        results[-1]["download_verified"] = True
        results[-1]["event"] = receipt["event"]["kind"]
        print(json.dumps(results[-1]), flush=True)
    if [x["currency"] for x in lab.public_history()] != ["SOL","BTC","ETH"]:
        raise AssertionError("public history does not match the three finalized local purchases")


if __name__ == "__main__":
    main()
