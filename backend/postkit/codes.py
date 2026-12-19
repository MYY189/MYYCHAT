"""Short unique post codes, e.g. "P-7K3QX9AB". No 0/O/1/I so they are easy to read out and type."""
import secrets

ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def new_post_code(prefix="P"):
    return f"{prefix}-" + "".join(secrets.choice(ALPHABET) for _ in range(8))


def new_feed_code():
    return new_post_code("T")


def new_space_code():
    return new_post_code("C")
