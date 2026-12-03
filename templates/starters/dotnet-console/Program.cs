// A command-line app: counts words in files or standard input. --self-test checks the logic.
public static class Counter
{
    public static (int Lines, int Words, int Chars) Count(string text)
    {
        var words = text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length;
        var lines = text.Length == 0 ? 0 : text.TrimEnd('\n').Split('\n').Length;
        return (lines, words, text.Length);
    }
}

public static class Program
{
    const string Help = "Usage: app [--self-test] [file ...]\nCounts lines, words and characters (standard input when no file is given).";

    public static int Main(string[] args)
    {
        if (args.Contains("--help")) { Console.WriteLine(Help); return 0; }
        if (args.Contains("--self-test")) return SelfTest();
        try
        {
            var text = args.Length == 0 ? Console.In.ReadToEnd() : string.Concat(args.Select(File.ReadAllText));
            var (l, w, c) = Counter.Count(text);
            Console.WriteLine($"{l} lines, {w} words, {c} characters");
            return 0;
        }
        catch (IOException e) { Console.Error.WriteLine(e.Message); return 1; }
    }

    static int SelfTest()
    {
        var fails = 0;
        void Check(bool ok, string what) { if (!ok) { Console.Error.WriteLine($"FAIL {what}"); fails++; } }
        Check(Counter.Count("one two\nthree\n") == (2, 3, 14), "count");
        Check(Counter.Count("") == (0, 0, 0), "empty");
        Console.WriteLine(fails == 0 ? "self-test passed" : $"{fails} failed");
        return fails == 0 ? 0 : 1;
    }
}
