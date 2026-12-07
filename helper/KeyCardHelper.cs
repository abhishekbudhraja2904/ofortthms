// OFORTT key-card helper (Windows, 32-bit, C# 5, built with the compiler that ships with Windows).
// Runs on the front-desk PC, listens on http://127.0.0.1:8765 (this PC only) and writes guest key cards through
// the lock maker's proRFL.DLL when the HMS in the browser asks. Contract: docs/helper-contract.md.
//   KeyCardHelper.exe setup   one-time: learn the hotel number from a door-opening card, create the pairing code
//   KeyCardHelper.exe         run the helper
// It never talks to the internet. Files it keeps next to itself: helper-config.txt (hotel number, pairing code),
// helper-cards.json (cards it has written).
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Dll
{
    const string N = "proRFL.dll";
    [DllImport(N, CallingConvention = CallingConvention.StdCall)] public static extern int initializeUSB(byte fUSB);
    [DllImport(N, CallingConvention = CallingConvention.StdCall)] public static extern int Buzzer(byte fUSB, int t);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int ReadCard(byte fUSB, StringBuilder buffer);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int GuestCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, string bDate, string eDate, string lockNo, StringBuilder cardHex);
    // Staff cards. Not documented by the lock maker: the number of details was read from the DLL and what each one means is a
    // best guess. The helper only checks that the card reads back as the right KIND; what it opens must be checked at a door.
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int FloorCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, string a11, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int BuildingCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, string a11, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int MasterCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, StringBuilder cardHex);
    // EXPERIMENTAL, undocumented: 6 details read from the DLL. Guessed: card slot, dai, the time from which older guest cards stop, output card text.
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int CheckOutCard(byte fUSB, int coID, byte cardNo, byte dai, string a5, StringBuilder cardHex);
    // Lost card: the lock maker's VB6 sample declares it (docs/vendor-sample-Module1.bas.txt). LCardNo is the ID of the card to forget,
    // the same number typed in the "Card No." box of OFORT's Lost Card screen. Confirmed by OFORT's software at a door, 7 Dec 2026.
    // The DLL wants the ID as RAW BYTES (8 hex characters = 4 bytes, ending in a zero byte). Passing the letters as text writes the wrong
    // number on the card (seen 7 Dec 2026: OFORT's card held B0 1C 34 87, ours held the letters of the ID).
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int LimitCard(byte fUSB, int coID, int cardNo, int dai, string bTime, byte[] lCardNo, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int CardErase(byte fUSB, int coID, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int GetCardTypeByCardDataStr(string cardHex, StringBuilder cardType);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int GetGuestLockNoByCardDataStr(int coID, string cardHex, StringBuilder lockNo);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int GetGuestETimeByCardDataStr(int coID, string cardHex, StringBuilder eTime);
}

class ApiError : Exception
{
    public int Http;
    public string Code;
    public ApiError(int http, string code, string message) : base(message) { Http = http; Code = code; }
}

static class Helper
{
    const byte USB = 1;                          // the proUSB encoder
    const string ConfigFile = "helper-config.txt";
    const string CardsFile = "helper-cards.json";
    const string Version = "0.1.0";

    static int port = 8765;
    static string token = "";
    static int coID = 0;
    static bool opened = false;
    static int nextSlot = 0;
    static readonly List<DateTime> recentWrites = new List<DateTime>();
    static List<Dictionary<string, object>> cards = new List<Dictionary<string, object>>();
    static readonly JavaScriptSerializer js = new JavaScriptSerializer();

    static int Main(string[] args)
    {
        try
        {
            LoadConfig();
            if (args.Length > 0 && args[0] == "setup") return Setup();
            return Serve();
        }
        catch (DllNotFoundException)
        {
            Console.WriteLine("PROBLEM: proRFL.dll (or d12.dll, d12c.dll, AESDIT.dll) was not found next to this program.");
        }
        catch (BadImageFormatException)
        {
            Console.WriteLine("PROBLEM: this program is not 32-bit. Build it again with build.bat.");
        }
        catch (Exception e)
        {
            Console.WriteLine("PROBLEM: " + e.Message);
        }
        return 1;
    }

    // ───── config and card log ─────
    static void LoadConfig()
    {
        if (File.Exists(ConfigFile))
        {
            foreach (string line in File.ReadAllLines(ConfigFile))
            {
                if (line.StartsWith("coID=")) int.TryParse(line.Substring(5), out coID);
                else if (line.StartsWith("token=")) token = line.Substring(6).Trim();
                else if (line.StartsWith("port=")) int.TryParse(line.Substring(5), out port);
            }
        }
        if (File.Exists(CardsFile))
        {
            try { cards = js.Deserialize<List<Dictionary<string, object>>>(File.ReadAllText(CardsFile, Encoding.UTF8)); }
            catch (Exception) { cards = new List<Dictionary<string, object>>(); }
        }
    }

    static void SaveConfig()
    {
        File.WriteAllText(ConfigFile, "coID=" + coID + "\r\ntoken=" + token + "\r\nport=" + port + "\r\n");
    }

    static void SaveCards()
    {
        File.WriteAllText(CardsFile, js.Serialize(cards), Encoding.UTF8);
    }

    // ───── setup ─────
    static int Setup()
    {
        Console.WriteLine("OFORTT key-card helper: one-time setup");
        if (!Open()) { Console.WriteLine("Could not open the encoder. Plug it in, and make sure OFORT's lock software is installed and logged in on this PC."); return 1; }
        Console.WriteLine("Put a card on the encoder that OPENS this hotel's doors (not a blank card).");
        Console.Write("Press Enter when it is on the encoder...");
        Console.ReadLine();
        string raw = ReadRaw();
        if (raw == null) { Console.WriteLine("Could not read a card."); return 1; }
        if (raw.Substring(24, 8) == "FFFFFFFF") { Console.WriteLine("That is a blank card. Use a card that opens a door."); return 1; }
        int i = Convert.ToInt32(raw.Substring(10, 4), 16) % 16384;
        i = i + Convert.ToInt32(raw.Substring(8, 2), 16) * 65536;
        coID = i;
        if (token.Length == 0)
        {
            byte[] b = new byte[16];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider()) { rng.GetBytes(b); }
            StringBuilder sb = new StringBuilder();
            foreach (byte x in b) sb.Append(x.ToString("x2"));
            token = sb.ToString();
        }
        SaveConfig();
        Dll.Buzzer(USB, 20);
        Console.WriteLine("Hotel number learned and saved.");
        bool copied = CopyToClipboard(token);
        Console.WriteLine();
        Console.WriteLine("PAIRING CODE: " + token);
        Console.WriteLine(copied ? "It has been copied. In the HMS, open 'Check-in and keys', press 'Set up the key-card helper' and paste it." : "Select it above and copy it, then paste it in the HMS under 'Check-in and keys' > 'Set up the key-card helper'.");
        Console.WriteLine("Keep the code private: do not paste it in chat.");
        Console.WriteLine("Then start the helper with StartHelper.bat and leave its window open.");
        return 0;
    }

    static bool CopyToClipboard(string text)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("clip");
            psi.RedirectStandardInput = true; psi.UseShellExecute = false; psi.CreateNoWindow = true;
            using (Process p = Process.Start(psi)) { p.StandardInput.Write(text); p.StandardInput.Close(); p.WaitForExit(3000); }
            return true;
        }
        catch (Exception) { return false; }
    }

    // ───── encoder ─────
    static bool Open()
    {
        if (opened) return true;
        if (Dll.initializeUSB(USB) != 0) return false;
        opened = true;
        return true;
    }

    /// Returns the raw card data, or null if there is no card.
    static string ReadRaw()
    {
        StringBuilder b = new StringBuilder(256);
        int st = Dll.ReadCard(USB, b);
        if (st != 0) return null;
        string raw = b.ToString();
        if (!raw.StartsWith("551501") || raw.Length < 32) return null;
        return raw;
    }

    static char KindOf(string raw)
    {
        StringBuilder t = new StringBuilder(32);
        if (Dll.GetCardTypeByCardDataStr(raw, t) != 0) return '?';
        string s = t.ToString();
        return s.Length > 0 ? s[0] : '?';
    }

    // The card keeps the year in a short form that repeats every 16 years: compare it modulo 16, the rest exactly.
    static bool ExpiryMatches(string expected, string actual)
    {
        actual = actual.Trim();
        if (expected.Length != 10 || actual.Length != 10) return false;
        int ey, ay;
        if (!int.TryParse(expected.Substring(0, 2), out ey) || !int.TryParse(actual.Substring(0, 2), out ay)) return false;
        return (ey % 16) == (ay % 16) && expected.Substring(2) == actual.Substring(2);
    }

    // ───── server ─────
    static int Serve()
    {
        if (coID == 0 || token.Length == 0)
        {
            Console.WriteLine("Setup has not been done on this PC. Run SetupHelper.bat first.");
            return 1;
        }
        TcpListener l = new TcpListener(IPAddress.Loopback, port);
        try { l.Start(); }
        catch (Exception e) { Console.WriteLine("Could not start on port " + port + ": " + e.Message + " Is the helper already running?"); return 1; }
        Console.Title = "OFORTT key-card helper";
        Console.WriteLine("OFORTT key-card helper " + Version + " is running on this PC (127.0.0.1:" + port + "). Leave this window open.");
        while (true)
        {
            TcpClient c = null;
            try { c = l.AcceptTcpClient(); Handle(c); }
            catch (Exception e) { Console.WriteLine("connection error: " + e.Message); }
            finally { if (c != null) { try { c.Close(); } catch (Exception) { } } }
        }
    }

    static int IndexOfHeaderEnd(byte[] buf, int len)
    {
        for (int i = 0; i + 3 < len; i++)
            if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10) return i;
        return -1;
    }

    static void Handle(TcpClient client)
    {
        client.ReceiveTimeout = 5000; client.SendTimeout = 5000;
        NetworkStream ns = client.GetStream();
        byte[] buf = new byte[131072];
        int len = 0, headerEnd = -1;
        while (headerEnd < 0 && len < buf.Length)
        {
            int n = ns.Read(buf, len, buf.Length - len);
            if (n <= 0) break;
            len += n;
            headerEnd = IndexOfHeaderEnd(buf, len);
        }
        if (headerEnd < 0) return;
        string head = Encoding.ASCII.GetString(buf, 0, headerEnd);
        string[] lines = head.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        string[] first = lines[0].Split(' ');
        if (first.Length < 2) return;
        string method = first[0].ToUpperInvariant();
        string target = first[1];
        string auth = "";
        int contentLength = 0;
        for (int i = 1; i < lines.Length; i++)
        {
            int k = lines[i].IndexOf(':');
            if (k <= 0) continue;
            string name = lines[i].Substring(0, k).Trim().ToLowerInvariant();
            string val = lines[i].Substring(k + 1).Trim();
            if (name == "authorization") auth = val;
            else if (name == "content-length") int.TryParse(val, out contentLength);
        }
        int bodyStart = headerEnd + 4;
        while (len - bodyStart < contentLength && len < buf.Length)
        {
            int n = ns.Read(buf, len, buf.Length - len);
            if (n <= 0) break;
            len += n;
        }
        string body = contentLength > 0 ? Encoding.UTF8.GetString(buf, bodyStart, Math.Min(contentLength, len - bodyStart)) : "";

        if (method == "OPTIONS") { Send(ns, 204, "No Content", ""); return; }

        string path = target, query = "";
        int q = target.IndexOf('?');
        if (q >= 0) { path = target.Substring(0, q); query = target.Substring(q + 1); }

        int status = 200;
        string json;
        try
        {
            if (auth != "Bearer " + token) throw new ApiError(401, "INVALID_REQUEST", "Bad or missing pairing code");
            object result = Route(method, path, query, body);
            json = js.Serialize(result);
        }
        catch (ApiError e)
        {
            status = e.Http;
            Dictionary<string, object> err = new Dictionary<string, object>();
            err["code"] = e.Code; err["message"] = e.Message;
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["error"] = err;
            json = js.Serialize(o);
        }
        catch (Exception e)
        {
            status = 500;
            Dictionary<string, object> err = new Dictionary<string, object>();
            err["code"] = "LOCK_SOFTWARE_ERROR"; err["message"] = e.Message;
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["error"] = err;
            json = js.Serialize(o);
        }
        Console.WriteLine(DateTime.Now.ToString("HH:mm:ss") + " " + method + " " + path + " -> " + status);
        Send(ns, status, status == 200 ? "OK" : "Error", json);
    }

    static void Send(NetworkStream ns, int code, string text, string body)
    {
        byte[] b = Encoding.UTF8.GetBytes(body);
        StringBuilder h = new StringBuilder();
        h.Append("HTTP/1.1 " + code + " " + text + "\r\n");
        h.Append("Content-Type: application/json\r\n");
        h.Append("Content-Length: " + b.Length + "\r\n");
        h.Append("Access-Control-Allow-Origin: *\r\n");
        h.Append("Access-Control-Allow-Headers: Authorization, Content-Type\r\n");
        h.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
        h.Append("Access-Control-Allow-Private-Network: true\r\n");
        h.Append("Connection: close\r\n\r\n");
        byte[] hb = Encoding.ASCII.GetBytes(h.ToString());
        ns.Write(hb, 0, hb.Length);
        if (b.Length > 0) ns.Write(b, 0, b.Length);
        ns.Flush();
    }

    // ───── routes ─────
    static object Route(string method, string path, string query, string body)
    {
        if (method == "GET" && path == "/v1/status") return Status();
        if (method == "GET" && path == "/v1/cards") return ListCards(query);
        if (method == "POST")
        {
            Dictionary<string, object> b = ParseBody(body);
            if (path == "/v1/cards/issue") return Issue(b);
            if (path == "/v1/cards/cancel") return Cancel(b);
            if (path == "/v1/cards/replace") return Replace(b);
            if (path == "/v1/cards/read") return ReadCardInfo();
            if (path == "/v1/cards/erase") return EraseCard();
            if (path == "/v1/cards/lost") return WriteLost(b);
        }
        throw new ApiError(404, "INVALID_REQUEST", "Unknown route");
    }

    static Dictionary<string, object> ParseBody(string body)
    {
        if (body.Trim().Length == 0) return new Dictionary<string, object>();
        try { return js.Deserialize<Dictionary<string, object>>(body); }
        catch (Exception) { throw new ApiError(400, "INVALID_REQUEST", "Body is not valid JSON"); }
    }

    static string Str(Dictionary<string, object> d, string k)
    {
        object v;
        if (!d.TryGetValue(k, out v) || v == null) return null;
        return Convert.ToString(v, CultureInfo.InvariantCulture);
    }

    static int? Int(Dictionary<string, object> d, string k)
    {
        object v;
        if (!d.TryGetValue(k, out v) || v == null) return null;
        try
        {
            decimal x = Convert.ToDecimal(v, CultureInfo.InvariantCulture);
            if (x != Math.Floor(x)) return -1;
            return (int)x;
        }
        catch (Exception) { return -1; }
    }

    static bool Bool(Dictionary<string, object> d, string k, bool def)
    {
        object v;
        if (!d.TryGetValue(k, out v) || v == null) return def;
        return v is bool ? (bool)v : def;
    }

    static Dictionary<string, object> Status()
    {
        Dictionary<string, object> s = new Dictionary<string, object>();
        s["provider"] = "proRFL";
        s["version"] = Version;
        s["encoderConnected"] = Open();
        s["encoderModel"] = "proUSB";
        s["lockSoftwareReachable"] = true;
        return s;
    }

    static object ListCards(string query)
    {
        string since = null;
        foreach (string part in query.Split('&'))
            if (part.StartsWith("since=")) since = Uri.UnescapeDataString(part.Substring(6));
        List<Dictionary<string, object>> r = new List<Dictionary<string, object>>();
        for (int i = cards.Count - 1; i >= 0; i--)
        {
            if (since != null && string.CompareOrdinal(Str(cards[i], "issuedAt"), since) <= 0) continue;
            r.Add(cards[i]);
        }
        return r;
    }

    static Dictionary<string, object> FindByRef(string reference)
    {
        foreach (Dictionary<string, object> c in cards) if (Str(c, "reference") == reference) return c;
        return null;
    }

    static string Ist(string iso)
    {
        DateTimeOffset d;
        if (!DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.None, out d))
            throw new ApiError(400, "INVALID_REQUEST", "Bad date: " + iso);
        return d.ToOffset(TimeSpan.FromMinutes(330)).ToString("yyMMddHHmm", CultureInfo.InvariantCulture);
    }

    static Dictionary<string, object> Issue(Dictionary<string, object> b)
    {
        string reference = Str(b, "reference");
        if (string.IsNullOrEmpty(reference)) throw new ApiError(400, "INVALID_REQUEST", "reference is required");
        Dictionary<string, object> existing = FindByRef(reference);
        if (existing != null) return existing;   // a retry never writes a second card

        string cardType = Str(b, "cardType");
        if (cardType == "checkout") return IssueCheckOut(b, reference);
        if (cardType == "staff" || cardType == "master") return IssueStaff(b, reference, cardType);
        if (cardType != "guest") throw new ApiError(400, "INVALID_REQUEST", "cardType must be guest, staff, master or checkout");
        string room = Str(b, "room"), lockNo = Str(b, "lockNo"), holder = Str(b, "holder"), issuedBy = Str(b, "issuedBy");
        string vFrom = Str(b, "validFrom"), vUntil = Str(b, "validUntil");
        if (string.IsNullOrEmpty(room)) throw new ApiError(400, "INVALID_REQUEST", "guest cards need a room");
        if (lockNo == null || lockNo.Length != 8) throw new ApiError(400, "INVALID_REQUEST", "guest cards need the room's 8-digit lock number");
        if (string.IsNullOrEmpty(holder) || string.IsNullOrEmpty(issuedBy) || string.IsNullOrEmpty(vFrom) || string.IsNullOrEmpty(vUntil))
            throw new ApiError(400, "INVALID_REQUEST", "holder, issuedBy, validFrom and validUntil are required");
        int? dai = Int(b, "dai");
        if (dai == null || dai < 0 || dai > 255) throw new ApiError(400, "INVALID_REQUEST", "dai must be a whole number from 0 to 255");
        int? slotIn = Int(b, "cardSlot");
        if (slotIn != null && (slotIn < 0 || slotIn > 15)) throw new ApiError(400, "INVALID_REQUEST", "cardSlot must be 0 to 15");
        DateTimeOffset f, u;
        if (!DateTimeOffset.TryParse(vFrom, CultureInfo.InvariantCulture, DateTimeStyles.None, out f) || !DateTimeOffset.TryParse(vUntil, CultureInfo.InvariantCulture, DateTimeStyles.None, out u))
            throw new ApiError(400, "INVALID_REQUEST", "validFrom and validUntil must be dates");
        if (u <= f) throw new ApiError(400, "INVALID_REQUEST", "validUntil must be after validFrom");
        if (u <= DateTimeOffset.Now) throw new ApiError(400, "INVALID_REQUEST", "validUntil is already in the past");
        bool dead = Bool(b, "deadbolt", true), pub = Bool(b, "publicDoors", false);

        // The encoder takes at most 16 cards a minute.
        DateTime now = DateTime.Now;
        recentWrites.RemoveAll(delegate(DateTime t) { return (now - t).TotalSeconds > 60; });
        if (recentWrites.Count >= 16) throw new ApiError(429, "RATE_LIMITED", "The encoder takes at most 16 cards a minute");

        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put a blank card on it and try again."); }
        char kind = KindOf(raw);
        if (kind != 'F' && kind != '6')
            throw new ApiError(400, "INVALID_REQUEST", "The card on the encoder is not a blank card or a guest card (kind '" + kind + "'). Put a blank card on it. Nothing was written.");

        int slot = slotIn.HasValue ? slotIn.Value : (nextSlot++ % 16);
        // The start time on the card is the TIME OF ISSUE (the maker's sample says so), not the check-in time. The lock appears to
        // use it to tell a newer card from an older one, so it must be the moment of writing. (Found on a real lock, 1 Dec 2026:
        // writing the check-in time, which was earlier than the previous card, made the lock refuse the card.)
        string begin = Ist(DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture)), end = Ist(vUntil);
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.GuestCard(USB, coID, (byte)slot, (byte)dai.Value, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), begin, end, lockNo, hex);
        recentWrites.Add(DateTime.Now);
        Dll.Buzzer(USB, 20);
        if (st != 0) throw new ApiError(502, "LOCK_SOFTWARE_ERROR", "The encoder refused (code " + st + "). Nothing was recorded; try a different card.");

        // The lock maker says a write can fail even when the call reports success, so read it back and check.
        Thread.Sleep(1000);
        string raw2 = ReadRaw();
        if (raw2 == null) throw new ApiError(502, "CARD_VERIFY_FAILED", "The card was written but could not be read back. Do not use it; try a fresh card.");
        StringBuilder ln = new StringBuilder(32), et = new StringBuilder(32);
        int a = Dll.GetGuestLockNoByCardDataStr(coID, raw2, ln);
        int e = Dll.GetGuestETimeByCardDataStr(coID, raw2, et);
        if (!(a == 0 && e == 0 && ln.ToString().Trim() == lockNo && ExpiryMatches(end, et.ToString())))
            throw new ApiError(502, "CARD_VERIFY_FAILED", "The card did not read back correctly. Do not use it; try a fresh card.");

        Dictionary<string, object> card = new Dictionary<string, object>();
        card["cardId"] = Guid.NewGuid().ToString();
        card["reference"] = reference;
        card["cardType"] = "guest";
        card["room"] = room;
        card["lockNo"] = lockNo;
        card["dai"] = dai.Value;
        card["cardSlot"] = slot;
        card["holder"] = holder;
        card["validFrom"] = vFrom;
        card["validUntil"] = vUntil;
        card["issuedBy"] = issuedBy;
        card["issuedAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        card["encoderCardId"] = raw2.Substring(24, 8);
        card["verified"] = true;
        card["status"] = "active";
        cards.Add(card);
        SaveCards();
        return card;
    }

    // Floor, building and master cards. See the note on the Dll imports: what the card opens must be checked at a door once.
    static string HourOf(string hhmm, int def)
    {
        if (string.IsNullOrEmpty(hhmm)) return def.ToString("00");
        int h;
        if (hhmm.Length < 2 || !int.TryParse(hhmm.Substring(0, 2), out h) || h < 0 || h > 23) throw new ApiError(400, "INVALID_REQUEST", "hours must look like 08:00");
        return h.ToString("00");
    }

    static Dictionary<string, object> IssueCheckOut(Dictionary<string, object> b, string reference)
    {
        string issuedBy = Str(b, "issuedBy");
        if (string.IsNullOrEmpty(issuedBy)) throw new ApiError(400, "INVALID_REQUEST", "issuedBy is required");
        DateTime now = DateTime.Now;
        recentWrites.RemoveAll(delegate(DateTime t) { return (now - t).TotalSeconds > 60; });
        if (recentWrites.Count >= 16) throw new ApiError(429, "RATE_LIMITED", "The encoder takes at most 16 cards a minute");
        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put a blank card on it and try again."); }
        char have = KindOf(raw);
        if (have != 'F' && have != '7')
            throw new ApiError(400, "INVALID_REQUEST", "The card on the encoder is not a blank card (kind '" + have + "'). Put a blank card on it. Nothing was written.");
        int slot = nextSlot++ % 16;
        string when = Ist(DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture));
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.CheckOutCard(USB, coID, (byte)slot, 1, when, hex);
        recentWrites.Add(DateTime.Now);
        Dll.Buzzer(USB, 20);
        if (st != 0) throw new ApiError(502, "LOCK_SOFTWARE_ERROR", "The encoder refused (code " + st + "). Nothing was recorded; try a different card.");
        Thread.Sleep(1000);
        string raw2 = ReadRaw();
        if (raw2 == null || KindOf(raw2) != '7')
            throw new ApiError(502, "CARD_VERIFY_FAILED", "The card did not read back as a check-out card. Do not use it; try a fresh card.");
        Dictionary<string, object> card = new Dictionary<string, object>();
        card["cardId"] = Guid.NewGuid().ToString();
        card["reference"] = reference;
        card["cardType"] = "checkout";
        card["area"] = "Check-out card";
        card["cardSlot"] = slot;
        card["holder"] = Str(b, "holder") ?? "Check-out card";
        card["issuedBy"] = issuedBy;
        card["issuedAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        card["encoderCardId"] = raw2.Substring(24, 8);
        card["verified"] = true;
        card["status"] = "active";
        cards.Add(card);
        SaveCards();
        return card;
    }

    static Dictionary<string, object> IssueStaff(Dictionary<string, object> b, string reference, string cardType)
    {
        string holder = Str(b, "holder"), issuedBy = Str(b, "issuedBy"), vFrom = Str(b, "validFrom"), vUntil = Str(b, "validUntil");
        if (string.IsNullOrEmpty(holder) || string.IsNullOrEmpty(issuedBy) || string.IsNullOrEmpty(vFrom) || string.IsNullOrEmpty(vUntil))
            throw new ApiError(400, "INVALID_REQUEST", "holder, issuedBy, validFrom and validUntil are required");
        string kind = cardType == "master" ? "master" : Str(b, "staffKind");
        if (kind != "master" && kind != "floor" && kind != "building") throw new ApiError(400, "INVALID_REQUEST", "staffKind must be floor or building");
        int building = 0, floor = 0;
        if (kind != "master")
        {
            int? bi = Int(b, "building");
            if (bi == null || bi < 0 || bi > 15) throw new ApiError(400, "INVALID_REQUEST", "building must be a whole number from 0 to 15");
            building = bi.Value;
        }
        if (kind == "floor")
        {
            int? fl = Int(b, "floor");
            if (fl == null || fl < 0 || fl > 98) throw new ApiError(400, "INVALID_REQUEST", "floor must be a whole number from 0 to 98");
            floor = fl.Value;
        }
        int? dai = Int(b, "dai");
        int daiV = dai.HasValue ? dai.Value : 1;
        if (daiV < 0 || daiV > 255) throw new ApiError(400, "INVALID_REQUEST", "dai must be a whole number from 0 to 255");
        int? slotIn = Int(b, "cardSlot");
        if (slotIn != null && (slotIn < 0 || slotIn > 15)) throw new ApiError(400, "INVALID_REQUEST", "cardSlot must be 0 to 15");
        DateTimeOffset f, u;
        if (!DateTimeOffset.TryParse(vFrom, CultureInfo.InvariantCulture, DateTimeStyles.None, out f) || !DateTimeOffset.TryParse(vUntil, CultureInfo.InvariantCulture, DateTimeStyles.None, out u))
            throw new ApiError(400, "INVALID_REQUEST", "validFrom and validUntil must be dates");
        if (u <= f) throw new ApiError(400, "INVALID_REQUEST", "validUntil must be after validFrom");
        if (u <= DateTimeOffset.Now) throw new ApiError(400, "INVALID_REQUEST", "validUntil is already in the past");
        bool dead = Bool(b, "deadbolt", kind == "master"), pub = Bool(b, "publicDoors", kind == "master");
        string hours = HourOf(Str(b, "hoursFrom"), 0) + HourOf(Str(b, "hoursTo"), 23);

        DateTime now = DateTime.Now;
        recentWrites.RemoveAll(delegate(DateTime t) { return (now - t).TotalSeconds > 60; });
        if (recentWrites.Count >= 16) throw new ApiError(429, "RATE_LIMITED", "The encoder takes at most 16 cards a minute");
        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put a blank card on it and try again."); }
        char have = KindOf(raw);
        char want = kind == "master" ? 'B' : kind == "building" ? 'C' : 'D';
        if (have != 'F' && have != want)
            throw new ApiError(400, "INVALID_REQUEST", "The card on the encoder is not a blank card (kind '" + have + "'). Put a blank card on it. Nothing was written.");

        int slot = slotIn.HasValue ? slotIn.Value : (nextSlot++ % 16);
        // Start one day early: a lock clock a few minutes behind would otherwise refuse a brand-new staff card.
        string begin = Ist(DateTimeOffset.Now.AddDays(-1).ToString("o", CultureInfo.InvariantCulture));
        string end = Ist(vUntil).Substring(0, 6) + "2359";
        string place = kind == "floor" ? building.ToString("00") + floor.ToString("00") : building.ToString("00");
        StringBuilder hex = new StringBuilder(256);
        int st;
        if (kind == "floor") st = Dll.FloorCard(USB, coID, (byte)slot, (byte)daiV, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), 0, begin, hours, end, place, hex);
        else if (kind == "building") st = Dll.BuildingCard(USB, coID, (byte)slot, (byte)daiV, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), 0, begin, hours, end, place, hex);
        else st = Dll.MasterCard(USB, coID, (byte)slot, (byte)daiV, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), 0, begin, hours, end, hex);
        recentWrites.Add(DateTime.Now);
        Dll.Buzzer(USB, 20);
        if (st != 0) throw new ApiError(502, "LOCK_SOFTWARE_ERROR", "The encoder refused (code " + st + "). Nothing was recorded; try a different card.");

        Thread.Sleep(1000);
        string raw2 = ReadRaw();
        if (raw2 == null || KindOf(raw2) != want)
            throw new ApiError(502, "CARD_VERIFY_FAILED", "The card did not read back as the right kind of card. Do not use it; try a fresh card.");

        Dictionary<string, object> card = new Dictionary<string, object>();
        card["cardId"] = Guid.NewGuid().ToString();
        card["reference"] = reference;
        card["cardType"] = cardType;
        card["area"] = Str(b, "area") ?? (kind == "master" ? "All doors" : kind == "building" ? "Building " + building : "Building " + building + ", floor " + floor);
        card["dai"] = daiV;
        card["cardSlot"] = slot;
        card["holder"] = holder;
        card["validFrom"] = vFrom;
        card["validUntil"] = vUntil;
        card["issuedBy"] = issuedBy;
        card["issuedAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        card["encoderCardId"] = raw2.Substring(24, 8);
        card["verified"] = true;
        card["status"] = "active";
        cards.Add(card);
        SaveCards();
        return card;
    }

    static string KindWord(char k)
    {
        switch (k)
        {
            case 'F': return "blank";
            case '6': return "guest";
            case 'B': return "master";
            case 'C': return "building";
            case 'D': return "floor";
            case 'A': return "emergency";
            case '7': return "checkout";
            case '4': return "lost";
            case '0': case '2': case '3': case '5': return "setting";
            default: return "other";
        }
    }

    static string KindLabel(char k)
    {
        switch (k)
        {
            case 'F': return "Blank card";
            case '6': return "Guest card";
            case 'B': return "Master card";
            case 'C': return "Building card";
            case 'D': return "Floor card";
            case 'A': return "Emergency card";
            case '7': return "Check-out card";
            case '4': return "Lost card";
            case '0': return "System card";
            case '2': return "Lock-number setting card";
            case '3': return "Clock setting card";
            case '5': return "Group-number setting card";
            case '1': return "Record card";
            case '8': return "Group card";
            default: return "A card the helper does not recognise";
        }
    }

    // Reads the card on the encoder and says what it is. Changes nothing.
    static Dictionary<string, object> ReadCardInfo()
    {
        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put the card flat on it and try again."); }
        char k = KindOf(raw);
        Dictionary<string, object> r = new Dictionary<string, object>();
        string id = raw.Substring(24, 8);
        r["encoderCardId"] = id;
        r["kind"] = KindWord(k);
        r["kindName"] = KindLabel(k);
        if (k == '6' && coID != 0)
        {
            StringBuilder ln = new StringBuilder(32), et = new StringBuilder(32);
            if (Dll.GetGuestLockNoByCardDataStr(coID, raw, ln) == 0) r["lockNo"] = ln.ToString().Trim();
            if (Dll.GetGuestETimeByCardDataStr(coID, raw, et) == 0)
            {
                string e = et.ToString().Trim();
                if (e.Length >= 10)
                {
                    // The card keeps the year in a short form that repeats every 16 years: take the year closest to now.
                    int y = 2000 + int.Parse(e.Substring(0, 2));
                    while (y < DateTime.Now.Year - 1) y += 16;
                    r["validUntil"] = y.ToString("0000") + "-" + e.Substring(2, 2) + "-" + e.Substring(4, 2) + "T" + e.Substring(6, 2) + ":" + e.Substring(8, 2) + ":00+05:30";
                }
            }
        }
        foreach (Dictionary<string, object> c in cards)
        {
            if (Str(c, "encoderCardId") != id) continue;
            Dictionary<string, object> rec = new Dictionary<string, object>();
            rec["reference"] = Str(c, "reference");
            rec["holder"] = Str(c, "holder");
            rec["area"] = Str(c, "area");
            rec["status"] = Str(c, "status");
            rec["room"] = Str(c, "room");
            r["record"] = rec;
        }
        return r;
    }

    // Wipes the card on the encoder. Only the card physically on the encoder is touched.
    static Dictionary<string, object> EraseCard()
    {
        if (coID == 0) throw new ApiError(409, "LOCK_SOFTWARE_ERROR", "The helper has not learned the hotel number yet.");
        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put the card flat on it and try again."); }
        string id = raw.Substring(24, 8);
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.CardErase(USB, coID, hex);
        Dll.Buzzer(USB, 20);
        if (st != 0) throw new ApiError(502, "LOCK_SOFTWARE_ERROR", "The encoder could not erase the card (code " + st + ").");
        Thread.Sleep(1000);
        string raw2 = ReadRaw();
        if (raw2 == null || KindOf(raw2) != 'F')
            throw new ApiError(502, "CARD_VERIFY_FAILED", "The card still does not read as blank. Try erasing it again.");
        // The card itself is now blank, so our own record of it is closed.
        foreach (Dictionary<string, object> c in cards)
            if (Str(c, "encoderCardId") == id && Str(c, "status") == "active")
            {
                c["status"] = "cancelled";
                c["cancelledAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
                c["cancelReason"] = "Card erased";
            }
        SaveCards();
        Dictionary<string, object> r = new Dictionary<string, object>();
        r["encoderCardId"] = id;
        r["erased"] = true;
        return r;
    }

    static Dictionary<string, object> CancelRecord(string cardId, string reason)
    {
        Dictionary<string, object> card = null;
        foreach (Dictionary<string, object> c in cards) if (Str(c, "cardId") == cardId) card = c;
        if (card == null) throw new ApiError(404, "CARD_NOT_FOUND", "No such card");
        if (Str(card, "status") == "active")
        {
            card["status"] = "cancelled";
            card["cancelledAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
            card["cancelReason"] = reason ?? "";
            SaveCards();
        }
        // Locks are offline: never claim the lock has refused the card.
        Dictionary<string, object> r = new Dictionary<string, object>();
        r["card"] = card;
        r["lockEnforcement"] = "unconfirmed";
        return r;
    }

    static Dictionary<string, object> Cancel(Dictionary<string, object> b)
    {
        string id = Str(b, "cardId");
        if (string.IsNullOrEmpty(id)) throw new ApiError(400, "INVALID_REQUEST", "cardId is required");
        return CancelRecord(id, Str(b, "reason"));
    }

    // A lost-card card: shown at a door, it makes that lock forget the card named on it (a guest key or a master card).
    // The DLL takes ONE card ID per card. The lock only learns it when the card is used at that door, so the answer is never "blocked".
    // "B01C3487" -> the 4 bytes B0 1C 34 87 plus a closing zero byte. Null if it is not 8 hex characters.
    static byte[] HexId(string id)
    {
        if (id == null || id.Length != 8) return null;
        byte[] r = new byte[5];
        for (int i = 0; i < 4; i++)
        {
            int hi = Uri.IsHexDigit(id[2 * i]) ? Convert.ToInt32(id.Substring(2 * i, 1), 16) : -1;
            int lo = Uri.IsHexDigit(id[2 * i + 1]) ? Convert.ToInt32(id.Substring(2 * i + 1, 1), 16) : -1;
            if (hi < 0 || lo < 0) return null;
            r[i] = (byte)(hi * 16 + lo);
        }
        return r;
    }

    static Dictionary<string, object> WriteLost(Dictionary<string, object> b)
    {
        string reference = Str(b, "reference");
        if (string.IsNullOrEmpty(reference)) throw new ApiError(400, "INVALID_REQUEST", "reference is required");
        Dictionary<string, object> existing = FindByRef(reference);
        if (existing != null) return existing;   // a retry never writes a second card
        List<string> ids = new List<string>();
        object rawIds;
        if (b.TryGetValue("lostCardIds", out rawIds) && rawIds is System.Collections.IEnumerable && !(rawIds is string))
            foreach (object o in (System.Collections.IEnumerable)rawIds) if (o != null && o.ToString().Trim() != "") ids.Add(o.ToString().Trim().ToUpperInvariant());
        if (ids.Count == 0) throw new ApiError(400, "INVALID_REQUEST", "lostCardIds is required");
        if (ids.Count > 1) throw new ApiError(400, "INVALID_REQUEST", "A lost-card card names one card. Write one lost-card card for each lost card.");
        string lostId = ids[0];
        byte[] lostBytes = HexId(lostId);
        if (lostBytes == null) throw new ApiError(400, "INVALID_REQUEST", "The lost card's ID must be 8 letters and digits from 0 to 9 and A to F, like B01C3487");
        int dai = 0; object dv;
        if (b.TryGetValue("dai", out dv) && dv != null) { try { dai = Convert.ToInt32(dv, CultureInfo.InvariantCulture); } catch (Exception) { throw new ApiError(400, "INVALID_REQUEST", "dai must be a whole number from 0 to 255"); } }
        if (dai < 0 || dai > 255) throw new ApiError(400, "INVALID_REQUEST", "dai must be a whole number from 0 to 255");
        int? slotIn = null; object sv;
        if (b.TryGetValue("cardSlot", out sv) && sv != null) { try { slotIn = Convert.ToInt32(sv, CultureInfo.InvariantCulture); } catch (Exception) { throw new ApiError(400, "INVALID_REQUEST", "cardSlot must be 0 to 15"); } }
        if (slotIn != null && (slotIn < 0 || slotIn > 15)) throw new ApiError(400, "INVALID_REQUEST", "cardSlot must be 0 to 15");
        if (coID == 0) throw new ApiError(409, "HOTEL_NUMBER_UNKNOWN", "The hotel number is not known yet. Set up the helper first.");

        DateTime now = DateTime.Now;
        recentWrites.RemoveAll(delegate(DateTime t) { return (now - t).TotalSeconds > 60; });
        if (recentWrites.Count >= 16) throw new ApiError(429, "RATE_LIMITED", "The encoder takes at most 16 cards a minute");
        if (!Open()) throw new ApiError(409, "ENCODER_NOT_CONNECTED", "Card encoder is not connected. Plug it in, and make sure OFORT's lock software is installed and logged in.");
        string raw = ReadRaw();
        if (raw == null) { opened = false; throw new ApiError(409, "NO_CARD_ON_ENCODER", "No card on the encoder. Put a blank card on it and try again."); }
        char have = KindOf(raw);
        if (have != 'F') throw new ApiError(400, "INVALID_REQUEST", "The card on the encoder is not a blank card (kind '" + have + "'). Put a blank card on it. Nothing was written.");
        if (raw.Substring(24, 8).ToUpperInvariant() == lostId) throw new ApiError(400, "INVALID_REQUEST", "That is the lost card itself. Use a different blank card.");

        int slot = slotIn.HasValue ? slotIn.Value : (nextSlot++ % 16);
        string begin = Ist(DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture));
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.LimitCard(USB, coID, slot, dai, begin, lostBytes, hex);
        recentWrites.Add(DateTime.Now);
        Dll.Buzzer(USB, 20);
        if (st != 0) throw new ApiError(502, "LOCK_SOFTWARE_ERROR", "The encoder refused (code " + st + "). Nothing was recorded; try a different card.");

        Thread.Sleep(1000);
        string raw2 = ReadRaw();
        if (raw2 == null) throw new ApiError(502, "CARD_VERIFY_FAILED", "The card was written but could not be read back. Do not use it; try a fresh card.");
        if (KindOf(raw2) != '4') throw new ApiError(502, "CARD_VERIFY_FAILED", "The card did not come out as a lost card. Do not use it; try a fresh card.");

        Dictionary<string, object> card = new Dictionary<string, object>();
        card["cardId"] = Guid.NewGuid().ToString();
        card["reference"] = reference;
        card["cardType"] = "lost";
        card["lockEnforcement"] = "unconfirmed";
        card["dai"] = dai;
        card["cardSlot"] = slot;
        card["holder"] = "Lost-card card";
        card["area"] = "Forgets card " + lostId;
        card["lostCardIds"] = new List<object>(new object[] { lostId });
        card["issuedAt"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        card["encoderCardId"] = raw2.Substring(24, 8);
        card["verified"] = true;
        card["status"] = "active";
        cards.Add(card);
        SaveCards();
        return card;
    }

    static Dictionary<string, object> Replace(Dictionary<string, object> b)
    {
        string oldId = Str(b, "oldCardId"), reason = Str(b, "reason");
        if (string.IsNullOrEmpty(oldId) || string.IsNullOrEmpty(reason)) throw new ApiError(400, "INVALID_REQUEST", "oldCardId and reason are required");
        bool known = false;
        foreach (Dictionary<string, object> c in cards) if (Str(c, "cardId") == oldId) known = true;
        if (!known) throw new ApiError(404, "CARD_NOT_FOUND", "Old card not found");
        Dictionary<string, object> newCard = Issue(b);
        Dictionary<string, object> r = new Dictionary<string, object>();
        r["newCard"] = newCard;
        r["cancelled"] = CancelRecord(oldId, reason);
        return r;
    }
}
