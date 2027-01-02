# Load test (local only, never touches the live database)
    bash up.sh            # start a private Postgres with every migration
    bash load.sh 1 1      # add hotel 1: 100 rooms, 20,000 bookings, bills, payments, invoices
    bash load.sh 2 9      # add 9 more (10 hotels)   ... bash load.sh 11 40 for 50 hotels
    bash bench.sh 1       # time each screen query as hotel 1's owner (best of 5)
    bash ex.sh "select …" # show the query plan as hotel 1's owner
    bash down.sh          # stop it
