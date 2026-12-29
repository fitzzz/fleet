fleet run find-and-fix.js --args '{"files": ["cart.js", "tax.js"]}'

# keep the script of a run, then use it by name
fleet save <run> --name find-and-fix
fleet run find-and-fix --args '{"files": ["login.js"]}'
