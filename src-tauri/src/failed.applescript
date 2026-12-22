on run argv
  display alert "Posse couldn’t start" message "Check the launch log for details, then open Posse again." buttons {"Show Log", "Close"} default button "Close"
  if button returned of result is "Show Log" then do shell script "open -t " & quoted form of item 1 of argv
end run
