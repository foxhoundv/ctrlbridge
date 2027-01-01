"""
Utility functions for parsing Wing OSC values and converting between formats.
"""

def _wing_db_to_raw(db: float) -> float:
    """
    Convert Wing dB push event value to raw 0.0–1.0 fader position for the UI.
    
    Calibrated against Wing bulk query ground truth:
      Two-segment piecewise:
        Linear  (-10dB .. +10dB): raw = 0.75 + dB * 0.025
        Power   (-144dB .. -10dB): raw = 0.5 * ((dB + 144) / 134) ^ 3.86
        Above +10dB: raw = 0.9233 + (dB - 10) * 0.01 (capped at 1.0)
    """
    if db <= -144.0:
        return 0.0
    elif db <= -10.0:
        t = (db + 144.0) / 134.0
        return max(0.0, 0.5 * (t ** 3.86))
    elif db <= 10.0:
        return max(0.0, min(1.0, 0.75 + db * 0.025))
    else:
        return min(1.0, 0.9233 + (db - 10.0) * 0.01)


def wing_raw_to_db(raw: float) -> float:
    """
    Convert raw 0.0–1.0 fader position to Wing dB value for OSC SET commands.
    
    V3.1.0 docs confirm Wing expects dB on SET:
      ->W /ch/2/fdr ,f [-3.0000]   ← dB, not raw
    
    Inverse piecewise from _wing_db_to_raw() data points.
    """
    if raw <= 0.0:
        return -144.0
    elif raw < 0.675:
        return (raw / 0.675 - 1.0) * 57.0 - 3.0
    elif raw <= 0.85:
        return (raw - 0.75) / 0.025
    elif raw <= 0.9233:
        return 4.0 + (raw - 0.85) / ((0.9233 - 0.85) / 6.0)
    else:
        return min(10.0, 10.0 + (raw - 0.9233) / 0.01)


def parse_wing_float(args) -> float:
    """
    Parse a Wing OSC float argument into a raw 0.0–1.0 fader position.
    
    Wing GET response (,sff): args = (ascii_label, raw_0_to_1, dB_value)
      → use args[1] directly — it IS the raw position.
    
    Wing PUSH event (,f via subscription): args = (dB_value,)
      → the pushed value is in dB, convert using _wing_db_to_raw().
    """
    if not args:
        return 0.0
    # ,sff GET reply: args[0] is the string label, args[1] is raw 0–1
    if isinstance(args[0], str) and len(args) >= 2:
        try:
            return max(0.0, min(1.0, float(args[1])))
        except (ValueError, TypeError):
            pass
    # ,f subscription push: args[0] is the dB value — convert to raw
    try:
        db = float(args[0])
        return _wing_db_to_raw(db)
    except (ValueError, TypeError):
        return 0.0


def parse_wing_int(args) -> int:
    """
    Parse Wing integer argument.
    
    Wing GET response for ints is ,sfi: [ascii_label, raw_0_to_1, int_value]
    Wing PUSH event (subscription) sends ,i: [int_value]
    Returns the integer value.
    """
    if not args:
        return 0
    # ,sfi format from GET: args = (label_str, raw_float, int_value)
    if isinstance(args[0], str) and len(args) >= 3:
        try:
            return int(args[2])
        except (ValueError, TypeError, IndexError):
            pass
    # ,i format from subscription: args = (int_value,)
    try:
        return int(args[0])
    except (ValueError, TypeError):
        return 0


def parse_wing_pan(args) -> float:
    """
    Parse Wing pan value and return normalised -1.0..1.0 for the UI.
    
    Wing GET reply (,sff): args = (ascii_str, raw_0_to_1, actual_value)
      - arg0 is a string
      - arg1 is normalised 0..1 (0.5 = centre)
      - arg2 IS the pan value in Wing's -100..100 range
      → use args[2]
    
    Wing push (,f): args = (actual_value,)
      - arg0 is the pan value in -100..100
      → use args[0]
    """
    if not args:
        return 0.0
    val = 0.0
    if isinstance(args[0], str):
        # GET reply: use args[2] — the actual -100..100 value
        try:
            val = float(args[2]) if len(args) >= 3 else 0.0
        except Exception:
            val = 0.0
    else:
        # push: arg0 is already the -100..100 value
        try:
            val = float(args[0])
        except Exception:
            val = 0.0
    return max(-1.0, min(1.0, val / 100.0))


def parse_wing_name(args) -> str:
    """
    Parse Wing name replies reliably.

    Some GET replies may include multiple string fields where the first item is
    a label/token and the final item is the user-visible name.
    """
    if not args:
        return ""

    def _clean_name_candidate(value) -> str:
        if isinstance(value, bytes):
            text = value.decode("utf-8", errors="ignore")
        else:
            text = str(value)
        # Wing may include null padding in fixed-size string fields.
        text = text.replace("\x00", "").strip()
        return text

    # Prefer the final meaningful string-like value; GET replies may include
    # leading label tokens before the actual user name.
    for candidate in reversed(args):
        if not isinstance(candidate, (str, bytes)):
            continue
        cleaned = _clean_name_candidate(candidate)
        if cleaned:
            return cleaned

    # Fallback for unusual payloads.
    try:
        return _clean_name_candidate(args[-1])
    except Exception:
        return ""
