# look for mistakes; this starts no agents
fleet check three-views.js

# run it and print the result
fleet run three-views.js --wait \
  --args '{"question": "Is our login safe?"}'
