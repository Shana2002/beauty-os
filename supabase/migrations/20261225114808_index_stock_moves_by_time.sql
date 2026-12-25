-- Support time-range queries across all inventory items.
create index stock_moves_posted_at_idx on salon.stock_moves using btree (posted_at);
