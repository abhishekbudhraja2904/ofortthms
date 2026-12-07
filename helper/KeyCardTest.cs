// OFORTT key-card test tool (step 1 of the Windows helper).
// A plain text-menu program that talks to the encoder through the lock maker's proRFL.DLL, the same way
// the maker's own demo does. Use it to prove, on a real lock, that the HMS can make working guest cards.
// Written for the C# compiler that ships with Windows (C# 5), 32-bit, so it needs no installation.
// Nothing here is sent anywhere: it only talks to the encoder, and keeps one small file (keycard-test-settings.txt).
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Dll
{
    const string N = "proRFL.dll";
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int GetDLLVersion(StringBuilder ver);
    [DllImport(N, CallingConvention = CallingConvention.StdCall)] public static extern int initializeUSB(byte fUSB);
    [DllImport(N, CallingConvention = CallingConvention.StdCall)] public static extern void CloseUSB(byte fUSB);
    [DllImport(N, CallingConvention = CallingConvention.StdCall)] public static extern int Buzzer(byte fUSB, int t);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)] public static extern int ReadCard(byte fUSB, StringBuilder buffer);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int GuestCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, string bDate, string eDate, string lockNo, StringBuilder cardHex);
    // EXPERIMENTAL staff cards. The maker gives no documentation for these. The number of details (12, 12, 11) was read from the DLL;
    // what each one means is a best guess, so these are for test cards at a test door only.
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int FloorCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, string a11, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int BuildingCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, string a11, StringBuilder cardHex);
    [DllImport(N, CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
    public static extern int MasterCard(byte fUSB, int coID, byte cardNo, byte dai, byte llock, byte pdoors, int x7, string a8, string a9, string a10, StringBuilder cardHex);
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

static class Program
{
    const byte USB = 1;                       // 1 = the proUSB encoder
    const string SettingsFile = "keycard-test-settings.txt";
    static bool opened = false;
    static int coID = 0;                      // the hotel number, learned from a door-opening card

    static int Main()
    {
        Console.Title = "OFORTT key-card test";
        Console.WriteLine("OFORTT key-card test tool");
        Console.WriteLine("This talks to the card encoder only. Nothing is sent over the internet.");
        LoadSettings();
        while (true)
        {
            Console.WriteLine();
            Console.WriteLine("  1  Check the encoder");
            Console.WriteLine("  2  Learn the hotel number from a card that opens the hotel's doors");
            Console.WriteLine("  3  Look at the card on the encoder");
            Console.WriteLine("  4  Write a GUEST card (use a spare card)");
            Console.WriteLine("  5  Erase the card on the encoder");
            Console.WriteLine("  6  EXPERIMENT: write a FLOOR card (spare card, test door only)");
            Console.WriteLine("  7  EXPERIMENT: write a BUILDING card (spare card, test door only)");
            Console.WriteLine("  8  EXPERIMENT: write a MASTER card (spare card, test door only, erase it afterwards)");
            Console.WriteLine("  9  Show what is written on a card (hotel number is hidden)");
            Console.WriteLine("  10 Encoder detection test (shows the codes the library gives back)");
            Console.WriteLine("  11 EXPERIMENT: write a LOST-CARD card (spare card; makes a lock forget a named card)");
            Console.WriteLine("  0  Quit");
            Console.WriteLine("  Hotel number: " + (coID == 0 ? "not learned yet" : "learned"));
            Console.Write("Choose: ");
            string c = (Console.ReadLine() ?? "").Trim();
            try
            {
                if (c == "1") CheckEncoder();
                else if (c == "2") LearnHotel();
                else if (c == "3") LookAtCard();
                else if (c == "4") WriteGuest();
                else if (c == "5") Erase();
                else if (c == "6") WriteStaff("floor");
                else if (c == "7") WriteStaff("building");
                else if (c == "8") WriteStaff("master");
                else if (c == "9") ShowRaw();
                else if (c == "10") DetectTest();
                else if (c == "11") WriteLost();
                else if (c == "0") break;
            }
            catch (DllNotFoundException)
            {
                Console.WriteLine("PROBLEM: proRFL.dll (or d12.dll, d12c.dll, AESDIT.dll) was not found next to this program. Copy all four files into this folder.");
            }
            catch (BadImageFormatException)
            {
                Console.WriteLine("PROBLEM: this program is not 32-bit. Build it again with build.bat.");
            }
            catch (Exception e)
            {
                Console.WriteLine("PROBLEM: " + e.Message);
            }
        }
        if (opened) { try { Dll.CloseUSB(USB); } catch (Exception) { } }
        return 0;
    }

    // ───── settings: only the hotel number, kept next to this program, never uploaded ─────
    static void LoadSettings()
    {
        try
        {
            if (File.Exists(SettingsFile))
            {
                foreach (string line in File.ReadAllLines(SettingsFile))
                    if (line.StartsWith("coID=")) int.TryParse(line.Substring(5), out coID);
            }
        }
        catch (Exception) { }
    }
    static void SaveSettings()
    {
        try { File.WriteAllText(SettingsFile, "coID=" + coID + Environment.NewLine); } catch (Exception) { }
    }

    // ───── helpers ─────
    static bool Open()
    {
        if (opened) return true;
        int st = Dll.initializeUSB(USB);
        if (st != 0)
        {
            Console.WriteLine("Could not open the encoder. Code " + st + ". Is it plugged in, and is OFORT's lock software installed and logged in on this PC?");
            return false;
        }
        opened = true;
        return true;
    }

    static string ReadRaw()
    {
        StringBuilder b = new StringBuilder(256);
        int st = Dll.ReadCard(USB, b);
        if (st != 0) { Console.WriteLine("Could not read the card. Code " + st + ". Is a card on the encoder?"); return null; }
        string raw = b.ToString();
        if (!raw.StartsWith("551501") || raw.Length < 32) { Console.WriteLine("The encoder did not detect a card. Put a card flat on the encoder and try again."); return null; }
        return raw;
    }

    static string CardId(string raw) { return raw.Substring(24, 8); }

    static string TypeName(string raw)
    {
        StringBuilder t = new StringBuilder(32);
        int st = Dll.GetCardTypeByCardDataStr(raw, t);
        if (st != 0) return "unknown (code " + st + ")";
        string s = t.ToString();
        char k = s.Length > 0 ? s[0] : '?';
        switch (k)
        {
            case '0': return "System card";
            case '1': return "Record card";
            case '2': return "Lock-number setting card";
            case '3': return "Clock setting card";
            case '4': return "Lost card";
            case '5': return "Group-number setting card";
            case '6': return "Guest card";
            case '7': return "Terminate card";
            case '8': return "Group card";
            case 'A': return "Emergency card";
            case 'B': return "Master card";
            case 'C': return "Building card";
            case 'D': return "Floor card";
            case 'F': return "Blank card";
            default: return "unknown type";
        }
    }

    // The card stores the year in a short form that repeats every 16 years (observed: a card written to expire in 2026 reads back as 10).
    // So compare month, day, hour and minute exactly, and the year only modulo 16.
    static bool ExpiryMatches(string expected, string actual)
    {
        actual = actual.Trim();
        if (expected.Length != 10 || actual.Length != 10) return false;
        int ey, ay;
        if (!int.TryParse(expected.Substring(0, 2), out ey) || !int.TryParse(actual.Substring(0, 2), out ay)) return false;
        return (ey % 16) == (ay % 16) && expected.Substring(2) == actual.Substring(2);
    }

    static bool Ask(string question, bool defaultYes)
    {
        Console.Write(question + (defaultYes ? " [Y/n] " : " [y/N] "));
        string a = (Console.ReadLine() ?? "").Trim().ToLowerInvariant();
        if (a == "") return defaultYes;
        return a == "y" || a == "yes";
    }

    static int AskNumber(string question, int def, int min, int max)
    {
        while (true)
        {
            Console.Write(question + " [" + def + "] ");
            string a = (Console.ReadLine() ?? "").Trim();
            if (a == "") return def;
            int v;
            if (int.TryParse(a, out v) && v >= min && v <= max) return v;
            Console.WriteLine("Type a whole number from " + min + " to " + max + ".");
        }
    }

    // ───── menu actions ─────
    /// Shows the plain result codes of three harmless calls, so we can learn how to tell "encoder plugged in" from "not plugged in".
    static void DetectTest()
    {
        Console.WriteLine("Remove any card from the encoder first.");
        int a = Dll.initializeUSB(USB);
        Console.WriteLine("initializeUSB code: " + a);
        int b = Dll.Buzzer(USB, 0);
        Console.WriteLine("Buzzer (silent) code: " + b);
        StringBuilder buf = new StringBuilder(256);
        int c = Dll.ReadCard(USB, buf);
        Console.WriteLine("ReadCard (no card) code: " + c + ", length of text: " + buf.Length);
        Console.WriteLine("Write these three numbers down, and say whether the encoder was plugged in.");
    }

    static void CheckEncoder()
    {
        StringBuilder v = new StringBuilder(128);
        int st = Dll.GetDLLVersion(v);
        Console.WriteLine("Card library version: " + (st == 0 ? v.ToString() : "unknown (code " + st + ")"));
        if (!Open()) return;
        Dll.Buzzer(USB, 20);
        Console.WriteLine("Encoder opened. You should have heard a beep.");
    }

    static void LearnHotel()
    {
        if (!Open()) return;
        Console.WriteLine("Put a card on the encoder that OPENS this hotel's doors (for example a guest card made in OFORT's lock software). Not a blank card.");
        Console.Write("Press Enter when it is on the encoder...");
        Console.ReadLine();
        string raw = ReadRaw();
        if (raw == null) return;
        if (CardId(raw) == "FFFFFFFF") { Console.WriteLine("That is a blank card. Use a card that opens a door."); return; }
        int i = Convert.ToInt32(raw.Substring(10, 4), 16) % 16384;
        i = i + Convert.ToInt32(raw.Substring(8, 2), 16) * 65536;
        coID = i;
        SaveSettings();
        Dll.Buzzer(USB, 20);
        Console.WriteLine("Hotel number learned and saved in " + SettingsFile + " (keep it private, do not paste it in chat).");
    }

    static void ShowRaw()
    {
        if (!Open()) return;
        string raw = ReadRaw();
        if (raw == null) return;
        Console.WriteLine("Kind of card: " + TypeName(raw));
        // positions 9-14 hold the hotel number, so they are hidden before anything is shown
        Console.WriteLine("Card data: " + raw.Substring(0, 8) + "xxxxxx" + raw.Substring(14));
    }

    static void LookAtCard()
    {
        if (!Open()) return;
        string raw = ReadRaw();
        if (raw == null) return;
        Console.WriteLine("Card ID: " + CardId(raw));
        Console.WriteLine("Kind of card: " + TypeName(raw));
        if (coID != 0)
        {
            StringBuilder ln = new StringBuilder(32);
            StringBuilder et = new StringBuilder(32);
            if (Dll.GetGuestLockNoByCardDataStr(coID, raw, ln) == 0) Console.WriteLine("Lock number on the card: " + ln.ToString());
            if (Dll.GetGuestETimeByCardDataStr(coID, raw, et) == 0) Console.WriteLine("Works until (YYMMDDHHMM): " + et.ToString() + "   (the year can look 16 years off: the card keeps it in a short form)");
        }
    }

    static void WriteGuest()
    {
        if (coID == 0) { Console.WriteLine("Learn the hotel number first (menu 2)."); return; }
        if (!Open()) return;
        Console.WriteLine("Lock number: 8 digits, from OFORT's lock software (Building Management, column Lock No.).");
        string lockNo;
        while (true)
        {
            Console.Write("Lock number for the test room: ");
            lockNo = (Console.ReadLine() ?? "").Trim();
            if (lockNo.Length == 8) break;
            Console.WriteLine("It must be exactly 8 characters.");
        }
        int dai = AskNumber("Dai (0 to 255). Use a number you have not used for this room before", 1, 0, 255);
        int slot = AskNumber("Card slot (0 to 15). Use a different one for each extra card of the same room", 0, 0, 15);
        bool dead = Ask("Should the card open the deadbolt?", true);
        bool pub = Ask("Should it open the public doors?", false);
        int hours = AskNumber("Hours the card should work, from now", 24, 1, 24 * 60);

        DateTime now = DateTime.Now;
        string begin = now.ToString("yyMMddHHmm");
        string end = now.AddHours(hours).ToString("yyMMddHHmm");
        Console.WriteLine();
        Console.WriteLine("About to write: lock " + lockNo + ", dai " + dai + ", slot " + slot + ", deadbolt " + (dead ? "yes" : "no") + ", public doors " + (pub ? "yes" : "no") + ", works until " + end + " (YYMMDDHHMM).");
        Console.WriteLine("This REPLACES whatever is on the card now. Use a spare card only.");
        Console.WriteLine("Note: a card with a different dai, once used at that door, stops older cards of that door from opening it.");
        if (!Ask("Go ahead?", false)) { Console.WriteLine("Cancelled."); return; }

        Console.Write("Put the spare card on the encoder and press Enter...");
        Console.ReadLine();
        if (ReadRaw() == null) return;

        StringBuilder hex = new StringBuilder(256);
        int st = Dll.GuestCard(USB, coID, (byte)slot, (byte)dai, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), begin, end, lockNo, hex);
        Dll.Buzzer(USB, 20);
        if (st != 0) { Console.WriteLine("The encoder refused. Code " + st + ". Nothing was confirmed; try a different card."); return; }

        // The maker says a write can fail even when the call reports success, so read the card back and check it.
        Thread.Sleep(1000);
        string raw = ReadRaw();
        if (raw == null) { Console.WriteLine("Written, but the card could not be read back. Do not trust this card."); return; }
        StringBuilder ln = new StringBuilder(32);
        StringBuilder et = new StringBuilder(32);
        int a = Dll.GetGuestLockNoByCardDataStr(coID, raw, ln);
        int b = Dll.GetGuestETimeByCardDataStr(coID, raw, et);
        bool ok = a == 0 && b == 0 && ln.ToString().Trim() == lockNo && ExpiryMatches(end, et.ToString());
        Console.WriteLine("Card ID: " + CardId(raw));
        Console.WriteLine(ok
            ? "VERIFIED: the card carries lock number " + lockNo + " and the expiry day and time are right (the card shows the year as " + et.ToString().Trim().Substring(0, 2) + ")."
            : "NOT VERIFIED: the card does not carry what was asked. Do not use it.");
        if (!ok) Console.WriteLine("Read back: lock number '" + ln.ToString().Trim() + "' (code " + a + "), expiry '" + et.ToString().Trim() + "' (code " + b + "). Asked for: lock '" + lockNo + "', expiry '" + end + "'.");
        if (ok) Console.WriteLine("Now take the card to the test door and try it. Tell me whether it opened, and which lock number you used.");
    }

    // EXPERIMENT. A lost-card card: shown at a door, it makes the lock forget the card whose ID is on it (guest key or master card).
    static void WriteLost()
    {
        if (coID == 0) { Console.WriteLine("Learn the hotel number first (menu 2)."); return; }
        if (!Open()) return;
        Console.WriteLine("EXPERIMENT. Use a SPARE card and a TEST door. The lost card is only forgotten at doors where this card is shown.");
        Console.Write("ID of the card to forget (menu 3 shows the Card ID of a card; 8 characters): ");
        string lost = (Console.ReadLine() ?? "").Trim().ToUpperInvariant();
        if (lost.Length != 8) { Console.WriteLine("The card ID is 8 letters and digits, like B01C3487."); return; }
        byte[] lostBytes = new byte[5];
        for (int i = 0; i < 4; i++)
        {
            try { lostBytes[i] = Convert.ToByte(lost.Substring(2 * i, 2), 16); }
            catch (Exception) { Console.WriteLine("The card ID can only use 0 to 9 and A to F."); return; }
        }
        int dai = AskNumber("Dai (0 to 255). For a master card, try 0", 0, 0, 255);
        int slot = AskNumber("Card slot (0 to 15)", 0, 0, 15);
        string begin = DateTime.Now.ToString("yyMMddHHmm");
        Console.WriteLine("About to write a LOST-CARD card for card " + lost + ", dai " + dai + ", slot " + slot + ", time " + begin + ".");
        if (!Ask("Go ahead? This REPLACES whatever is on the card now.", false)) { Console.WriteLine("Cancelled."); return; }
        Console.Write("Put the spare card on the encoder and press Enter...");
        Console.ReadLine();
        if (ReadRaw() == null) return;
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.LimitCard(USB, coID, slot, dai, begin, lostBytes, hex);
        Dll.Buzzer(USB, 20);
        if (st != 0) { Console.WriteLine("The encoder refused. Code " + st + ". Nothing was confirmed; try a different card."); return; }
        Thread.Sleep(1000);
        string raw = ReadRaw();
        if (raw == null) { Console.WriteLine("Written, but the card could not be read back. Do not trust this card."); return; }
        Console.WriteLine("Card ID: " + CardId(raw));
        Console.WriteLine("Kind of card now: " + TypeName(raw));
        Console.WriteLine("Test: 1) the lost card opens the test door. 2) show THIS card at the door. 3) the lost card should now be refused. Tell me what happened.");
    }

    // EXPERIMENT. Floor, building and master cards. The lock maker has not documented these calls, so the meaning of the
    // "small number" and of the 4-digit hours field below are guesses. Write only to a spare card and try it only at a test door.
    static void WriteStaff(string kind)
    {
        if (coID == 0) { Console.WriteLine("Learn the hotel number first (menu 2)."); return; }
        if (!Open()) return;
        Console.WriteLine("EXPERIMENT: the lock maker has not documented this card. Use a SPARE card and a TEST door only.");
        if (kind == "master") Console.WriteLine("A master card opens EVERY door it is made for. Erase it (menu 5) when the test is over.");
        int building = 0, floor = 0;
        if (kind != "master") building = AskNumber("Building number (0 to 15, the first two digits of the lock number)", 1, 0, 15);
        if (kind == "floor") floor = AskNumber("Floor number (0 to 98, the next two digits of the lock number)", 1, 0, 98);
        int days = AskNumber("Days the card should work, from today", 30, 1, 3650);
        int h1 = AskNumber("Works from this hour of the day (0 to 23)", 0, 0, 23);
        int h2 = AskNumber("Works until this hour of the day (0 to 23)", 23, 0, 23);
        bool dead = Ask("Should the card open the deadbolt?", kind == "master");
        bool pub = Ask("Should it open the public doors?", kind == "master");
        int dai = AskNumber("Dai (0 to 255). A higher number than the last card of this kind replaces the older ones", 1, 0, 255);
        int slot = AskNumber("Card slot (0 to 15)", 0, 0, 15);
        int x7 = AskNumber("EXPERIMENTAL small number (the 7th detail; its meaning is unknown). Leave 0 unless told otherwise", 0, 0, 255);

        DateTime now = DateTime.Now;
        string begin = now.ToString("yyMMddHHmm");
        string end = now.AddDays(days).ToString("yyMMdd") + "2359";
        string hours = h1.ToString("00") + h2.ToString("00");
        string where = kind == "floor" ? building.ToString("00") + floor.ToString("00") : building.ToString("00");
        Console.WriteLine();
        Console.WriteLine("About to write a " + kind.ToUpper() + " card. Details sent:");
        Console.WriteLine("  dai " + dai + ", slot " + slot + ", deadbolt " + (dead ? "yes" : "no") + ", public doors " + (pub ? "yes" : "no") + ", small number " + x7);
        Console.WriteLine("  begin " + begin + ", expiry " + end + ", hours field '" + hours + "'" + (kind == "master" ? "" : ", place field '" + where + "'"));
        Console.WriteLine("This REPLACES whatever is on the card now. Keep a copy of the lines above so we can compare with what the door does.");
        if (!Ask("Go ahead?", false)) { Console.WriteLine("Cancelled."); return; }
        Console.Write("Put the spare card on the encoder and press Enter...");
        Console.ReadLine();
        if (ReadRaw() == null) return;

        StringBuilder hex = new StringBuilder(256);
        int st;
        if (kind == "floor") st = Dll.FloorCard(USB, coID, (byte)slot, (byte)dai, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), x7, begin, hours, end, where, hex);
        else if (kind == "building") st = Dll.BuildingCard(USB, coID, (byte)slot, (byte)dai, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), x7, begin, hours, end, where, hex);
        else st = Dll.MasterCard(USB, coID, (byte)slot, (byte)dai, (byte)(dead ? 1 : 0), (byte)(pub ? 1 : 0), x7, begin, hours, end, hex);
        Dll.Buzzer(USB, 20);
        if (st != 0) { Console.WriteLine("The encoder refused. Code " + st + ". Nothing was confirmed; try a different card."); return; }

        Thread.Sleep(1000);
        string raw = ReadRaw();
        if (raw == null) { Console.WriteLine("Written, but the card could not be read back. Do not trust this card."); return; }
        string typeName = TypeName(raw);
        string want = kind == "floor" ? "Floor card" : kind == "building" ? "Building card" : "Master card";
        Console.WriteLine("Card ID: " + CardId(raw));
        Console.WriteLine("Kind of card now: " + typeName);
        Console.WriteLine(typeName == want
            ? "The card is the right KIND. What it opens and when is NOT checked here: take it to the test door and tell me what happened."
            : "NOT the kind asked for. Do not use this card.");
        Console.WriteLine("Please tell me: did it open the door, how many beeps if not, and the details printed above.");
    }

    static void Erase()
    {
        if (coID == 0) { Console.WriteLine("Learn the hotel number first (menu 2)."); return; }
        if (!Open()) return;
        Console.Write("Put the card to erase on the encoder and press Enter...");
        Console.ReadLine();
        string raw = ReadRaw();
        if (raw == null) return;
        Console.WriteLine("Card ID: " + CardId(raw) + ", " + TypeName(raw));
        if (!Ask("Erase this card?", false)) { Console.WriteLine("Cancelled."); return; }
        StringBuilder hex = new StringBuilder(256);
        int st = Dll.CardErase(USB, coID, hex);
        Dll.Buzzer(USB, 20);
        Console.WriteLine(st == 0 ? "Card erased." : "Could not erase. Code " + st + ".");
    }
}
