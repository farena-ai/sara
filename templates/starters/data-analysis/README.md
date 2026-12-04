# __PROJECT_NAME__

A data analysis project.

- `analysis.ipynb`: the notebook: reads `datasets/sales.csv`, sums it up per month and region and draws charts.
- `lib.py`: the calculations as plain Python (tested by `python3 -m unittest`, no packages needed).
- `datasets/`: the data. Put your own CSV here and change the notebook's first cell.

Run the notebook on the project's Build tab (Notebooks and charts card): it runs on the server with a time limit
and at most two CPU cores, and the card shows its charts. "Turn into an app" makes a Streamlit app from it.

On your own computer: `python3 -m pip install -r requirements.txt`, then `jupyter lab`.
